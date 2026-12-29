import { useState } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createHandlers, MOCK_DATA_DIR, MOCK_WORKTREE_BASE } from '@delta/api-mocks';
import type { EraseResponse, StorageWorktree, StorageWorktreeBranch } from '@delta/wire-gen';
import { EraseBlock } from './EraseBlock';
import { renderWithApi } from './testSupport';

const server = setupServer(...createHandlers());

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => server.resetHandlers(...createHandlers()));
afterAll(() => server.close());

/** A branch Delta cut for a session it lists, merged or not (`null`: not asked). */
function ours(name: string, merged: boolean | null): StorageWorktreeBranch {
  return { name, created_for_session: true, merged };
}

/** A branch Delta did not cut for a session it lists. */
function notOurs(name: string): StorageWorktreeBranch {
  return { name, created_for_session: false, merged: null };
}

/** A registered worktree under the mock base, checked out on `branch`. */
function worktree(
  name: string,
  state: { dirty?: boolean; in_use: boolean },
  branch: StorageWorktreeBranch | null,
  launchBranch: StorageWorktreeBranch | null = null,
): StorageWorktree {
  return {
    path: `${MOCK_WORKTREE_BASE}/${name}`,
    in_use: state.in_use,
    repo_root: '/home/u/src/delta',
    dirty: state.dirty ?? false,
    branch,
    launch_branch: launchBranch,
    modified_at: null,
  };
}

/** Open the confirmation and return the confirming button. */
function openConfirmation(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Erase everything…' }));
  return screen.getByRole('button', { name: 'Erase everything and stop Delta' });
}

/** Open the confirmation, type the word, press the button, and return it. */
function confirmErase(): HTMLElement {
  const confirm = openConfirmation();
  fireEvent.change(screen.getByLabelText('Word to confirm'), {
    target: { value: 'erase' },
  });
  fireEvent.click(confirm);
  return confirm;
}

describe('EraseBlock', () => {
  it('names the worktrees that will stay before anything is confirmed', async () => {
    renderWithApi(<EraseBlock active />);

    const kept = await screen.findByTestId('storage-erase-kept');
    expect(within(kept).getByText('x7c1-delta-leftover-dirty')).toBeInTheDocument();
    expect(within(kept).getByText('x7c1-delta-leftover-unregistered')).toBeInTheDocument();
    expect(within(kept).queryByText('x7c1-delta-leftover-clean')).toBeNull();
    expect(within(kept).queryByText('x7c1-delta-session-1')).toBeNull();
    expect(screen.queryByTestId('storage-erase-confirm')).toBeNull();
  });

  it('names the branches that will stay, and why, before anything is confirmed', async () => {
    server.use(
      http.get('*/api/storage/worktrees', () =>
        HttpResponse.json({
          worktrees: [
            worktree('dirty', { dirty: true, in_use: true }, ours('delta-dirty', null)),
            worktree('leftover', { in_use: false }, notOurs('delta-gone')),
            worktree('merged', { in_use: true }, ours('delta-merged', true)),
            worktree('started-on-feature', { in_use: true }, notOurs('feature')),
            worktree('unmerged', { in_use: true }, ours('delta-unmerged', false)),
            worktree('detached', { in_use: true }, null),
            // Sessions that checked out another branch in their worktree.
            worktree(
              'switched',
              { in_use: true },
              notOurs('fix'),
              ours('delta-switched', false),
            ),
            worktree(
              'switched-merged',
              { in_use: true },
              notOurs('fix-2'),
              ours('delta-switched-merged', true),
            ),
          ],
        }),
      ),
    );
    renderWithApi(<EraseBlock active />);

    const branches = await screen.findByTestId('storage-erase-kept-branches');
    const lines = within(branches)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(lines).toEqual([
      'delta-dirty, because its worktree has changes and stays.',
      'delta-gone, because no session Delta lists owns it.',
      'feature, because Delta did not create it.',
      'delta-unmerged, because it is not merged.',
      'fix, because Delta did not create it.',
      'delta-switched, because it is not merged.',
      'fix-2, because Delta did not create it.',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Erase everything…' }));
    expect(screen.getByTestId('storage-erase-confirm')).toHaveTextContent(
      'The worktrees, branches and clones listed above as staying remain on disk.',
    );
    expect(screen.getByTestId('storage-erase-kept-branches')).toBeInTheDocument();
  });

  it('says so when no branch will stay', async () => {
    server.use(
      http.get('*/api/storage/worktrees', () =>
        HttpResponse.json({
          worktrees: [worktree('merged', { in_use: true }, ours('delta-merged', true))],
        }),
      ),
    );
    renderWithApi(<EraseBlock active />);

    expect(await screen.findByTestId('storage-erase-kept-branches')).toHaveTextContent(
      "No branch of Delta's worktrees will stay.",
    );
  });

  it('holds the button back until the word is typed', async () => {
    renderWithApi(<EraseBlock active />);

    const confirm = openConfirmation();
    const input = screen.getByLabelText('Word to confirm');
    expect(input).toHaveFocus();
    expect(confirm).toBeDisabled();
    fireEvent.change(input, { target: { value: 'eras' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(input, { target: { value: 'erase' } });
    expect(confirm).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('storage-erase-confirm')).toBeNull();
    expect(screen.getByRole('button', { name: 'Erase everything…' })).toHaveFocus();
    expect(openConfirmation()).toBeDisabled();
  });

  it('replaces the app with the report once the erase succeeds', async () => {
    renderWithApi(<EraseBlock active />);

    confirmErase();

    const page = await screen.findByTestId('erased-page');
    expect(screen.queryByTestId('storage-erase')).toBeNull();
    const removed = within(page).getByTestId('erased-removed');
    expect(removed).toHaveTextContent(`${MOCK_WORKTREE_BASE}/x7c1-delta-leftover-clean`);
    expect(removed).toHaveTextContent(MOCK_DATA_DIR);
    const kept = within(page).getByTestId('erased-kept');
    expect(kept).toHaveTextContent(
      `Worktree ${MOCK_WORKTREE_BASE}/x7c1-delta-leftover-dirty, because it has uncommitted or untracked files.`,
    );
    expect(kept).toHaveTextContent(
      `Worktree ${MOCK_WORKTREE_BASE}/x7c1-delta-leftover-unregistered, because git does not know it as a worktree.`,
    );
    expect(within(page).getByRole('status')).toHaveTextContent(
      'Delta has stopped. Close this tab.',
    );
  });

  it('names the clones of Delta\'s the erase removed and kept', async () => {
    const report: EraseResponse = {
      removed: {
        sessions: 1,
        worktrees: [],
        branches: [],
        clones: ['/home/u/.delta/repos/x7c1/delta'],
        data_dir: MOCK_DATA_DIR,
      },
      kept: [
        {
          session_id: null,
          kind: 'clone',
          target: '/home/u/.delta/repos/x7c1/other',
          reason: 'dirty',
          detail: null,
        },
      ],
    };
    server.use(http.post('*/api/storage/erase', () => HttpResponse.json(report)));
    renderWithApi(<EraseBlock active />);

    confirmErase();

    const page = await screen.findByTestId('erased-page');
    expect(within(page).getByTestId('erased-removed-clones')).toHaveTextContent(
      'Removed the clone of x7c1/delta.',
    );
    expect(within(page).getByTestId('erased-kept')).toHaveTextContent(
      'Kept the clone of x7c1/other at /home/u/.delta/repos/x7c1/other: it has uncommitted changes.',
    );
  });

  it('says so when no worktree will stay', async () => {
    server.use(
      http.get('*/api/storage/worktrees', () => HttpResponse.json({ worktrees: [] })),
    );
    renderWithApi(<EraseBlock active />);

    expect(await screen.findByTestId('storage-erase-kept')).toHaveTextContent(
      'No worktree will stay: none has changes.',
    );
  });

  it('says so when the worktrees that will stay cannot be listed', async () => {
    server.use(
      http.get('*/api/storage/worktrees', () =>
        HttpResponse.json({ error: 'boom', code: 'internal' }, { status: 500 }),
      ),
    );
    renderWithApi(<EraseBlock active />);

    expect(await screen.findByTestId('storage-erase-kept-error')).toHaveTextContent(
      'Could not list the worktrees and branches that will stay',
    );
    expect(screen.queryByTestId('storage-erase-kept')).toBeNull();
    expect(screen.queryByTestId('storage-erase-kept-branches')).toBeNull();
  });

  it('lists what will stay once a failed listing is retried', async () => {
    server.use(
      http.get(
        '*/api/storage/worktrees',
        () => HttpResponse.json({ error: 'boom', code: 'internal' }, { status: 500 }),
        { once: true },
      ),
    );
    renderWithApi(<EraseBlock active />);

    await screen.findByTestId('storage-erase-kept-error');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByTestId('storage-erase-kept')).toBeInTheDocument();
    expect(screen.queryByTestId('storage-erase-kept-error')).toBeNull();
  });

  it('still shows the report when the block was left while the erase ran', async () => {
    let answer: () => void = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      // Holds the request, then falls through to the default handler's answer.
      http.post('*/api/storage/erase', async () => {
        await answered;
      }),
    );
    function Leavable() {
      const [shown, setShown] = useState(true);
      return (
        <>
          <button onClick={() => setShown(false)}>Leave</button>
          {shown && <EraseBlock active />}
        </>
      );
    }
    renderWithApi(<Leavable />);

    confirmErase();
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(screen.queryByTestId('storage-erase')).toBeNull();
    answer();

    expect(await screen.findByTestId('erased-page')).toBeInTheDocument();
  });

  it('says part may be done and lets the user try again when the erase fails', async () => {
    server.use(
      http.post('*/api/storage/erase', () =>
        HttpResponse.json({ error: 'listing the worktree base failed', code: 'internal' }, { status: 500 }),
      ),
    );
    renderWithApi(<EraseBlock active />);

    const confirm = confirmErase();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not finish erasing');
    expect(alert).toHaveTextContent('try again to erase the rest');
    expect(confirm).toBeEnabled();
  });

  it('says so when an erase is already running', async () => {
    server.use(
      http.post('*/api/storage/erase', () =>
        HttpResponse.json(
          { error: 'an erase is already in progress', code: 'erase_in_progress' },
          { status: 409 },
        ),
      ),
    );
    renderWithApi(<EraseBlock active />);

    confirmErase();

    expect(await screen.findByRole('alert')).toHaveTextContent('An erase is already running.');
    expect(screen.queryByTestId('erased-page')).toBeNull();
  });

  it('lists the clones erasing removes, and the ones that stay with why', async () => {
    const repos = '/home/u/.delta/repos';
    server.use(
      http.get('*/api/storage/delta-clones', () =>
        HttpResponse.json({
          clones: [
            { path: `${repos}/solo/tool`, kept_reason: null, detail: null },
            { path: `${repos}/x7c1/delta`, kept_reason: 'unpushed_commits', detail: null },
            { path: `${repos}/x7c1/other`, kept_reason: null, detail: null },
            { path: `${repos}/x7c1/coffret`, kept_reason: 'worktree_left', detail: null },
            {
              path: `${repos}/x7c1/broken`,
              kept_reason: 'failed',
              detail: 'git error: not a repository',
            },
          ],
        }),
      ),
    );
    renderWithApi(<EraseBlock active />);

    const removed = await screen.findByTestId('storage-erase-clones-removed');
    expect(
      within(removed)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['solo/tool', 'x7c1/other']);
    expect(within(removed).getByText('solo/tool')).toHaveAttribute(
      'title',
      `${repos}/solo/tool`,
    );
    const kept = screen.getByTestId('storage-erase-clones-kept');
    expect(
      within(kept)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'x7c1/delta, because it has commits not pushed to any remote.',
      'x7c1/broken, because checking it for work failed: git error: not a repository.',
    ]);
    // A clone a worktree is still made from goes with that worktree when the
    // erase removes it first, so it is promised neither way.
    const withWorktrees = screen.getByTestId('storage-erase-clones-with-worktrees');
    expect(withWorktrees).toHaveTextContent(
      'Each stays while one of those worktrees does',
    );
    expect(
      within(withWorktrees)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['x7c1/coffret']);
  });

  it('says so when Delta holds no clone', async () => {
    server.use(
      http.get('*/api/storage/delta-clones', () => HttpResponse.json({ clones: [] })),
    );
    renderWithApi(<EraseBlock active />);

    expect(await screen.findByTestId('storage-erase-clones')).toHaveTextContent(
      'Delta holds no clone of a repository.',
    );
  });

  it('offers a retry when the clones cannot be listed', async () => {
    let fail = true;
    server.use(
      http.get('*/api/storage/delta-clones', () =>
        fail
          ? HttpResponse.json({ error: 'boom' }, { status: 500 })
          : HttpResponse.json({
              clones: [
                { path: '/home/u/.delta/repos/x7c1/delta', kept_reason: null, detail: null },
              ],
            }),
      ),
    );
    renderWithApi(<EraseBlock active />);

    expect(await screen.findByTestId('storage-erase-clones-error')).toHaveTextContent(
      "Could not list Delta's clones of repositories",
    );
    fail = false;
    fireEvent.click(
      within(screen.getByTestId('storage-erase-clones-error').parentElement as HTMLElement).getByRole(
        'button',
        { name: 'Retry' },
      ),
    );
    expect(await screen.findByTestId('storage-erase-clones-removed')).toHaveTextContent(
      'x7c1/delta',
    );
  });
});
