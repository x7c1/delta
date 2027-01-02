import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createHandlers } from '@delta/api-mocks';
import type {
  RemoveDeltaCloneResponse,
  StorageDeltaClone,
  StorageDeltaCloneSession,
  StorageDeltaCloneSizesResponse,
} from '@delta/wire-gen';
import { DeltaClonesBlock, SHOWN_CLONE_SESSIONS } from './DeltaClonesBlock';
import { deltaClone, renderWithApi } from './testSupport';

const server = setupServer(...createHandlers());

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  server.resetHandlers(...createHandlers());
  server.events.removeAllListeners();
});
afterAll(() => server.close());

const REPOS = '/home/u/.delta/repos';
const free = deltaClone(`${REPOS}/x7c1/dotfiles`, { has_ignored_files: true });
/** A session that uses a clone, named by its branch. */
function usingSession(
  branch: string,
  state: StorageDeltaCloneSession['state'],
): StorageDeltaCloneSession {
  return { id: `sess-${branch}`, title: null, branch_at_launch: branch, state };
}
const used = deltaClone(`${REPOS}/x7c1/delta`, {
  removal_blocked_reason: 'in_use_by_another_session',
  sessions: [usingSession('fix-login', 'open')],
});
const broken = deltaClone(`${REPOS}/x7c1/broken`, {
  removal_blocked_reason: 'failed',
  removal_blocked_detail: 'git error: not a repository',
});
const plain = deltaClone(`${REPOS}/solo/tool`);

/** Answer the list with `clones`, and the sizes as `sizes` (a never-settling request when absent). */
function answering(clones: StorageDeltaClone[], sizes?: StorageDeltaCloneSizesResponse) {
  server.use(
    http.get('*/api/storage/delta-clones', () => HttpResponse.json({ clones })),
    http.get('*/api/storage/delta-clones/sizes', async () => {
      if (sizes === undefined) {
        await new Promise(() => {});
      }
      return HttpResponse.json(sizes);
    }),
  );
}

/** The row of the clone of `repository`. */
async function rowOf(repository: string) {
  const rows = await screen.findAllByTestId('storage-delta-clone');
  const row = rows.find((candidate) => within(candidate).queryByText(repository));
  if (!row) {
    throw new Error(`no row for ${repository}`);
  }
  return row;
}

/** Record every removal request's body. */
function recordRemovals(): unknown[] {
  const bodies: unknown[] = [];
  server.events.on('request:start', async ({ request }) => {
    if (request.method === 'DELETE' && request.url.endsWith('/api/storage/delta-clones')) {
      bodies.push(await request.clone().json());
    }
  });
  return bodies;
}

describe('DeltaClonesBlock', () => {
  it('lists the clones before their sizes are known, then shows each size', async () => {
    let release = () => {};
    const measured = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get('*/api/storage/delta-clones', () => HttpResponse.json({ clones: [free, used] })),
      http.get('*/api/storage/delta-clones/sizes', async () => {
        await measured;
        return HttpResponse.json({
          sizes: [
            { path: used.path, bytes: null, error: 'permission denied' },
            { path: free.path, bytes: 2048, error: null },
          ],
        });
      }),
    );
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('x7c1/dotfiles');
    expect(within(row).getByText('Measuring…')).toBeInTheDocument();
    expect(within(row).getByTitle(free.path)).toBeInTheDocument();

    release();

    expect(await within(row).findByText('2.0 KB')).toBeInTheDocument();
    expect(within(await rowOf('x7c1/delta')).getByText('Size unknown')).toHaveAttribute(
      'title',
      'permission denied',
    );
  });

  it('holds back Remove with the reason for a clone that cannot be removed', async () => {
    answering([free, used, broken]);
    renderWithApi(<DeltaClonesBlock active />);

    const usedRow = await rowOf('x7c1/delta');
    const usedRemove = within(usedRow).getByRole('button', {
      name: 'Remove the clone of x7c1/delta',
    });
    expect(usedRemove).toBeDisabled();
    expect(usedRemove).toHaveAccessibleDescription(
      'Cannot be removed: a listed session uses it. Used by fix-login.',
    );
    expect(within(await rowOf('x7c1/broken')).getByTestId('storage-delta-clone-blocked'))
      .toHaveTextContent('Cannot be removed: checking it failed: git error: not a repository.');
    const freeRow = await rowOf('x7c1/dotfiles');
    expect(
      within(freeRow).getByRole('button', { name: 'Remove the clone of x7c1/dotfiles' }),
    ).toBeEnabled();
    expect(within(freeRow).queryByTestId('storage-delta-clone-blocked')).toBeNull();
  });

  it('names the sessions that use a clone, marking closed and waiting ones', async () => {
    const shared = deltaClone(`${REPOS}/x7c1/coffret`, {
      removal_blocked_reason: 'in_use_by_another_session',
      sessions: [
        usingSession('fix-login', 'open'),
        usingSession('old-idea', 'closed'),
        { id: 'sess-waiting-123456', title: 'Port the parser', branch_at_launch: null, state: 'waiting' },
      ],
    });
    answering([shared, free]);
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('x7c1/coffret');
    const list = within(row).getByRole('list', {
      name: 'Sessions that use the clone of x7c1/coffret',
    });
    expect(
      within(list)
        .getAllByTestId('storage-delta-clone-session')
        .map((item) => item.textContent),
    ).toEqual(['fix-login', 'old-idea (closed)', 'Port the parser (waiting for the clone)']);
    expect(within(row).queryByTestId('storage-delta-clone-sessions-rest')).toBeNull();
    expect(row).toHaveTextContent(
      'A closed session counts too: it can be resumed in this clone until it is removed.',
    );
    expect(
      within(await rowOf('x7c1/dotfiles')).queryByTestId('storage-delta-clone-sessions'),
    ).toBeNull();
  });

  it('names the first few sessions of a long list and counts the rest', async () => {
    const sessions = Array.from({ length: SHOWN_CLONE_SESSIONS + 2 }, (_, n) =>
      usingSession(`topic-${n}`, 'closed'),
    );
    answering([
      deltaClone(`${REPOS}/x7c1/delta`, {
        removal_blocked_reason: 'in_use_by_another_session',
        sessions,
      }),
    ]);
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('x7c1/delta');
    expect(
      within(row)
        .getAllByTestId('storage-delta-clone-session')
        .map((item) => item.textContent),
    ).toEqual(
      sessions.slice(0, SHOWN_CLONE_SESSIONS).map((s) => `${s.branch_at_launch} (closed)`),
    );
    expect(within(row).getByTestId('storage-delta-clone-sessions-rest')).toHaveTextContent(
      'and 2 more sessions',
    );
  });

  it("names every session that keeps a clone in its disabled Remove button's description", async () => {
    const sessions = [
      usingSession('fix-login', 'open'),
      ...Array.from({ length: SHOWN_CLONE_SESSIONS }, (_, n) =>
        usingSession(`topic-${n}`, 'closed'),
      ),
      { id: 'sess-waiting-123456', title: 'Port the parser', branch_at_launch: null, state: 'waiting' as const },
    ];
    answering([
      deltaClone(`${REPOS}/x7c1/delta`, {
        removal_blocked_reason: 'in_use_by_another_session',
        sessions,
      }),
    ]);
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('x7c1/delta');
    expect(
      within(row).getByRole('button', { name: 'Remove the clone of x7c1/delta' }),
    ).toHaveAccessibleDescription(
      'Cannot be removed: a listed session uses it. Used by fix-login, topic-0 (closed), ' +
        'topic-1 (closed), topic-2 (closed), Port the parser (waiting for the clone).',
    );
    expect(within(row).getByTestId('storage-delta-clone-sessions-described')).toHaveClass(
      'sr-only',
    );
  });

  it('confirms first, naming the breakage of outside references and the ignored files there are', async () => {
    answering([free]);
    const removals = recordRemovals();
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('x7c1/dotfiles');
    fireEvent.click(within(row).getByRole('button', { name: 'Remove the clone of x7c1/dotfiles' }));

    const confirm = within(row).getByTestId('storage-delta-clone-confirm');
    expect(confirm).toHaveTextContent(`Remove the clone of x7c1/dotfiles at ${free.path}?`);
    expect(confirm).toHaveTextContent(
      'Anything that refers to this path — symlinks, settings, scripts — will break.',
    );
    expect(confirm).toHaveTextContent('Files git ignores are removed too. This clone has some');
    expect(removals).toEqual([]);

    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(within(row).queryByTestId('storage-delta-clone-confirm')).toBeNull();
    expect(removals).toEqual([]);
  });

  it('says ignored files go without claiming there are any when there are none', async () => {
    answering([plain]);
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('solo/tool');
    fireEvent.click(within(row).getByRole('button', { name: 'Remove the clone of solo/tool' }));

    const confirm = within(row).getByTestId('storage-delta-clone-confirm');
    expect(confirm).toHaveTextContent('Files git ignores are removed too.');
    expect(confirm).not.toHaveTextContent('This clone has some');
  });

  it('removes the clone once confirmed and says so', async () => {
    let clones = [free, used];
    server.use(
      http.get('*/api/storage/delta-clones', () => HttpResponse.json({ clones })),
      http.delete('*/api/storage/delta-clones', () => {
        clones = [used];
        const body: RemoveDeltaCloneResponse = {
          removed: true,
          kept_reason: null,
          detail: null,
          trust_entry_kept: null,
        };
        return HttpResponse.json(body);
      }),
    );
    const removals = recordRemovals();
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('x7c1/dotfiles');
    fireEvent.click(within(row).getByRole('button', { name: 'Remove the clone of x7c1/dotfiles' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Remove clone' }));

    expect(await screen.findByTestId('storage-delta-clones-result')).toHaveTextContent(
      'Removed the clone of x7c1/dotfiles.',
    );
    await waitFor(() => expect(screen.queryByText('x7c1/dotfiles')).toBeNull());
    expect(removals).toEqual([{ path: free.path }]);
  });

  it('says why the server kept a clone that became used while the confirmation was open', async () => {
    let clones = [free];
    server.use(
      http.get('*/api/storage/delta-clones', () => HttpResponse.json({ clones })),
      http.delete('*/api/storage/delta-clones', () => {
        clones = [
          {
            ...free,
            removal_blocked_reason: 'in_use_by_another_session',
            sessions: [usingSession('late-start', 'open')],
          },
        ];
        const body: RemoveDeltaCloneResponse = {
          removed: false,
          kept_reason: 'in_use_by_another_session',
          detail: null,
          trust_entry_kept: null,
        };
        return HttpResponse.json(body);
      }),
    );
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('x7c1/dotfiles');
    fireEvent.click(within(row).getByRole('button', { name: 'Remove the clone of x7c1/dotfiles' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Remove clone' }));

    expect(await within(row).findByRole('alert')).toHaveTextContent(
      'Kept: a listed session uses it.',
    );
    await waitFor(() =>
      expect(within(row).getByRole('button', { name: 'Remove clone' })).toBeDisabled(),
    );
    expect(screen.queryByTestId('storage-delta-clones-result')).toBeNull();
  });

  it('says nothing was removed when the clone is no longer one of Delta\'s', async () => {
    let clones = [free, used];
    server.use(
      http.get('*/api/storage/delta-clones', () => HttpResponse.json({ clones })),
      http.delete('*/api/storage/delta-clones', () => {
        clones = [used];
        return HttpResponse.json(
          { error: 'not one of Delta\'s clones', code: 'not_a_delta_clone' },
          { status: 409 },
        );
      }),
    );
    renderWithApi(<DeltaClonesBlock active />);

    const row = await rowOf('x7c1/dotfiles');
    fireEvent.click(within(row).getByRole('button', { name: 'Remove the clone of x7c1/dotfiles' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Remove clone' }));

    expect(await screen.findByTestId('storage-delta-clones-result')).toHaveTextContent(
      `Nothing was removed: ${free.path} is no longer one of Delta's clones.`,
    );
    await waitFor(() => expect(screen.queryByText('x7c1/dotfiles')).toBeNull());
  });

  it('says so when Delta holds no clone', async () => {
    answering([], { sizes: [] });
    renderWithApi(<DeltaClonesBlock active />);

    expect(await screen.findByTestId('storage-no-delta-clones')).toHaveTextContent(
      'Delta holds no clone of a repository.',
    );
  });
});
