import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { createHandlers, SESSION_ID } from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { SessionListItem } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { useLiveStore } from '../../store/liveStore';
import { useNavStore } from '../../store/navStore';
import { useNotificationStore } from '../../store/notificationStore';
import { SessionNode } from './SessionNode';

const server = setupServer(...createHandlers());

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  // Running and unread are read from the live store (thread-keyed), OR-aggregated
  // over the session's threads onto the collapsed row; the permission badge is
  // read from `notices`. Reset all of them between cases.
  useLiveStore.setState({
    runningThreads: {},
    unread: {},
    runningSubagents: {},
    notices: {},
  });
  // The card header and thread tree now drive focus through `useNavStore`
  // directly (rather than an `onFocus` prop), so clear the nav selection
  // between cases too.
  useNavStore.setState({ focusedSessionId: null, activeThreadId: null });
  // A `Remove` pushes onto the app-wide snackbar queue either way — refused or
  // done — and that queue outlives the render; drain it so one case cannot see
  // another's notification.
  useNotificationStore.setState({ notifications: [] });
});
afterAll(() => server.close());

/** Flag the session's main thread (id 1) running in the store. */
function setRunning() {
  useLiveStore.setState({ runningThreads: { [SESSION_ID]: { 1: true } } });
}

/**
 * Flag a sub-thread (id 2, i.e. NOT the main thread) running in the store.
 * The header spinner is keyed off the main thread alone, so this lets a test
 * assert that sub-thread activity does not light the header.
 */
function setSubThreadRunning() {
  useLiveStore.setState({ runningThreads: { [SESSION_ID]: { 2: true } } });
}

/** Flag the session's main thread (id 1) unread in the store. */
function setUnread() {
  useLiveStore.setState({ unread: { 1: 1 } });
}

/**
 * Record a pending permission notice for the session in the live store. The
 * row now reads its permission state from `notices` with a narrow selector
 * (rather than taking a `needsPermission` prop), so tests seed the store.
 */
function setNeedsPermission() {
  useLiveStore.setState({
    notices: {
      [SESSION_ID]: [
        {
          kind: 'permission',
          requestId: 1,
          toolName: 'Bash',
          toolInput: '{}',
          dismissed: false,
          queued: [],
          pendingCount: 1,
        },
      ],
    },
  });
}

/** Record a background subagent running on the session's main thread (id 1). */
function setRunningSubagent() {
  useLiveStore.setState({
    runningSubagents: {
      [SESSION_ID]: [
        {
          threadId: 1,
          toolUseId: 'toolu_bg',
          subagentType: null,
          description: null,
          background: true,
        },
      ],
    },
  });
}

const item: SessionListItem = {
  session: {
    id: SESSION_ID,
    cwd: '/home/dev/project',
    transcript_path: '',
    title: null,
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    opened_at: '2026-01-01T00:00:00.000Z',
    branch_at_launch: 'main',
    repo_root: '/home/dev/project',
    repository_display_name: 'dev/project',
    provider: 'claude',
    provider_session_id: null,
    provider_thread_id: null,
    pull_request_number: null,
    failure_reason: null,
    closed_reason: null,
  },
  open: true,
  pane_starting: false,
  hooks_unreachable: false,
  agent_settings_confirmation: null,
  turn: { state: 'idle', send_id: null, thread_id: null },
  running_subagents: [],
  main_thread_id: 1,
  threads: [
    {
      id: 1,
      session_id: SESSION_ID,
      title: 'main',
      parent_thread_id: null,
      root_message_uuid: null,
      locator_quote: null,
      created_at: '2026-01-01T00:00:00Z',
      last_activity_at: null,
    },
  ],
  last_activity_at: '2026-01-01T00:00:00Z',
};

/**
 * The same row before its launch registered: listed from the moment its first
 * send was accepted, so `status: 'spawning'` and no live pane yet.
 */
const spawningItem: SessionListItem = {
  ...item,
  session: { ...item.session, status: 'spawning' },
  open: false,
};

function renderNode(props: Partial<ComponentProps<typeof SessionNode>>) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <SessionNode item={item} isFocused={false} {...props} />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('SessionNode running indicator', () => {
  it('renders the running indicator when the main thread of the session is running', () => {
    // `setRunning` flags the main thread (id 1) running; the header spinner is
    // scoped to the main thread, so this is the trigger case for the spinner.
    setRunning();
    renderNode({});

    const running = screen.getByTestId('session-running');
    expect(running).toBeInTheDocument();
    // The compact glyph is aria-hidden, so an accessible "running" label is
    // paired with it for assistive tech.
    expect(running).toHaveTextContent('running');
  });

  it('does not render the running indicator when no thread is running', () => {
    renderNode({});

    expect(screen.queryByTestId('session-running')).not.toBeInTheDocument();
  });

  it('does not light the header when only a sub-thread is running', () => {
    // Sub-thread activity has its own spinner inside the ThreadTree below; the
    // header spinner is keyed off the main thread alone to avoid double-marking
    // the same activity.
    setSubThreadRunning();
    renderNode({});

    expect(screen.queryByTestId('session-running')).not.toBeInTheDocument();
  });

  it('shows the running indicator and the permission badge together', () => {
    setRunning();
    setNeedsPermission();
    renderNode({});

    expect(screen.getByTestId('session-running')).toBeInTheDocument();
    expect(
      screen.getByTestId('session-permission-badge'),
    ).toBeInTheDocument();
  });

  it('shows the running indicator when only a subagent is running on the main thread', () => {
    // The launching turn has ended but its background subagent keeps working;
    // the main thread still reads as running (`setRunningSubagent` records its
    // subagent against thread id 1), so the row shows the spinner.
    setRunningSubagent();
    renderNode({});

    expect(screen.getByTestId('session-running')).toBeInTheDocument();
  });
});

describe('SessionNode unread indicator', () => {
  it('renders the unread dot when a thread is unread and not running', () => {
    setUnread();
    renderNode({});

    const unread = screen.getByTestId('session-unread');
    expect(unread).toBeInTheDocument();
    // The dot itself is aria-hidden, so an accessible "unread" label is paired
    // with it for assistive tech.
    expect(unread).toHaveTextContent('unread');
  });

  it('does not render the unread dot when no thread is unread', () => {
    renderNode({});

    expect(screen.queryByTestId('session-unread')).not.toBeInTheDocument();
  });

  it('hides the unread dot while running (running takes precedence)', () => {
    setUnread();
    setRunning();
    renderNode({});

    // A session processing again shows the live spinner, not a stale dot.
    expect(screen.getByTestId('session-running')).toBeInTheDocument();
    expect(screen.queryByTestId('session-unread')).not.toBeInTheDocument();
  });

  it('suppresses the unread dot while a launched subagent is still running', () => {
    // The turn completed (unread bumped) but its background subagent is still
    // working: the thread reads as running, so the row shows the spinner and not
    // the "done while you were away" dot until the subagent finishes.
    setUnread();
    setRunningSubagent();
    renderNode({});

    expect(screen.getByTestId('session-running')).toBeInTheDocument();
    expect(screen.queryByTestId('session-unread')).not.toBeInTheDocument();
  });

  it('lights the running spinner from a subagent alone, with no turn running', () => {
    // The navigator carries no separate subagent badge: a running subagent
    // (background here, so it outlives its launching turn) folds into the row's
    // "running", which is the single signal the user needs from another session
    // — "this one is still working" — regardless of what is running inside.
    setRunningSubagent();
    renderNode({});

    expect(screen.getByTestId('session-running')).toBeInTheDocument();
    expect(
      screen.queryByTestId('session-subagent-badge'),
    ).not.toBeInTheDocument();
  });
});

describe('SessionNode repo line', () => {
  it('renders the backend repository_display_name and shows repo_root in the tooltip', () => {
    renderNode({});

    const repo = screen.getByTestId('session-repo');
    expect(repo).toHaveTextContent('dev/project');
    // The short label is the primary path; the tooltip carries the full
    // working-tree path so the user can still see exactly where the
    // session is running.
    expect(repo).toHaveAttribute('title', '/home/dev/project');
    // Both the primary and the fallback path RTL-truncate: a long `org/repo`
    // should clip the org and keep the repo name (`…/repo`), not the other
    // way around.
    expect(repo.className).toContain('[direction:rtl]');
  });

  it('falls back to the cwd basename and RTL-truncates when repository_display_name is null', () => {
    // A legacy row (predates the column) OR a session launched outside any
    // git repo: backend sends `repository_display_name: null`, frontend
    // renders the cwd basename instead. RTL truncation is shared with the
    // primary path so the fallback also keeps the meaningful tail of a long
    // local path.
    const legacy: SessionListItem = {
      ...item,
      session: {
        ...item.session,
        repository_display_name: null,
        repo_root: null,
        cwd: '/home/dev/projects/local-only',
      },
    };
    renderNode({ item: legacy });

    const repo = screen.getByTestId('session-repo');
    expect(repo).toHaveTextContent('local-only');
    expect(repo).toHaveAttribute('title', '/home/dev/projects/local-only');
    expect(repo.className).toContain('[direction:rtl]');
  });

  it('omits the repo span entirely when no usable label can be derived', () => {
    // Neither a backend label nor a cwd basename — the line-2 left span is
    // omitted (the rest of the row still renders).
    const empty: SessionListItem = {
      ...item,
      session: {
        ...item.session,
        repository_display_name: null,
        repo_root: null,
        cwd: '',
      },
    };
    renderNode({ item: empty });

    expect(screen.queryByTestId('session-repo')).not.toBeInTheDocument();
  });
});

describe('SessionNode pull request', () => {
  /** The row as it looks for a session started from the PR tab. */
  function itemFromPr(
    pullRequestNumber: number | null,
    repositoryDisplayName: string | null = 'x7c1/delta',
  ): SessionListItem {
    return {
      ...item,
      session: {
        ...item.session,
        repository_display_name: repositoryDisplayName,
        pull_request_number: pullRequestNumber,
      },
    };
  }

  it('links the PR number to GitHub in a new tab', () => {
    renderNode({ item: itemFromPr(138) });

    const link = screen.getByTestId('session-pull-request');
    expect(link).toHaveTextContent('#138');
    expect(link).toHaveAttribute(
      'href',
      'https://github.com/x7c1/delta/pull/138',
    );
    expect(link).toHaveAttribute('target', '_blank');
    // `noopener` is what keeps the opened tab from reaching back into the app.
    expect(link.getAttribute('rel')).toContain('noopener');
    // `#138` alone names nothing outside the card, so the accessible name (and
    // the hover title) spell the destination out.
    expect(link).toHaveAccessibleName('Open pull request #138 on GitHub');
    expect(link.getAttribute('title')).toBe(
      'Open pull request #138 on GitHub',
    );
  });

  it('keeps the link out of the card focus button', () => {
    // Interactive content inside a `<button>` is invalid HTML, and a nested
    // link would also focus the session on the way to GitHub. The link must be
    // a sibling of the focus button, not a descendant.
    renderNode({ item: itemFromPr(138) });

    const button = screen.getByTestId('session-node');
    const link = screen.getByTestId('session-pull-request');
    expect(button.contains(link)).toBe(false);
    expect(link.closest('button')).toBeNull();
  });

  it('renders the number as plain text when no GitHub repo can be named', () => {
    // A clone with no `origin` falls back to a working-tree basename, which
    // names no GitHub repository — show the number, never an invented URL.
    renderNode({ item: itemFromPr(138, 'delta') });

    const slot = screen.getByTestId('session-pull-request');
    expect(slot).toHaveTextContent('#138');
    expect(slot.tagName).toBe('SPAN');
    expect(slot).not.toHaveAttribute('href');
  });

  it('renders the number as plain text when the session has no repo label', () => {
    renderNode({ item: itemFromPr(138, null) });

    const slot = screen.getByTestId('session-pull-request');
    expect(slot).toHaveTextContent('#138');
    expect(slot.tagName).toBe('SPAN');
  });

  it('renders nothing in the slot for a session not started from a PR', () => {
    renderNode({ item: itemFromPr(null) });

    expect(
      screen.queryByTestId('session-pull-request'),
    ).not.toBeInTheDocument();
  });

  it('shows the PR while the session is still starting', () => {
    // The row is listed from the moment the send is accepted, and the number is
    // written on that same eager row — so a `spawning` card already names it.
    renderNode({
      item: {
        ...spawningItem,
        session: { ...spawningItem.session, pull_request_number: 138 },
      },
    });

    expect(screen.getByTestId('session-pull-request')).toHaveTextContent(
      '#138',
    );
  });
});

describe('SessionNode branch display', () => {
  it('shortens a delta-managed branch and exposes the full name on hover', () => {
    // Sessions delta spawns get a `delta-<uuid>` branch on disk; the inline
    // span shows a readable 8-char form while the `title` keeps the full
    // identifier recoverable.
    const branch = 'delta-019ef8ff-76aa-7870-a0dd-3a5856d28d79';
    renderNode({
      item: {
        ...item,
        session: { ...item.session, branch_at_launch: branch },
      },
    });

    const span = screen.getByTestId('session-branch');
    expect(span).toHaveTextContent('019ef8ff');
    expect(span.textContent).not.toContain('delta-');
    expect(span.getAttribute('title')).toBe(branch);
  });

  it('leaves a user-named branch unchanged', () => {
    // The helper is a no-op for any name that does not match the
    // `delta-<uuid>` pattern, so plain branches render verbatim.
    renderNode({
      item: {
        ...item,
        session: { ...item.session, branch_at_launch: 'feat/example' },
      },
    });

    const span = screen.getByTestId('session-branch');
    expect(span).toHaveTextContent('feat/example');
    expect(span.getAttribute('title')).toBe('feat/example');
  });
});

describe('SessionNode status', () => {
  it('reads Open for a live session and Closed for a torn-down one', () => {
    const { unmount } = renderNode({});
    expect(screen.getByRole('status', { name: 'Open' })).toBeInTheDocument();
    unmount();

    renderNode({ item: { ...item, open: false } });
    expect(screen.getByRole('status', { name: 'Closed' })).toBeInTheDocument();
  });

  it('reads Starting while the session’s launch has not registered', () => {
    // A starting session is listed from the moment its first send is accepted.
    // It has no live pane, so it would otherwise read `Closed` — which invites
    // a resume the server refuses. `Starting` is the third state: something to
    // wait out, not to act on.
    renderNode({ item: spawningItem });

    expect(screen.getByRole('status', { name: 'Starting' })).toBeInTheDocument();
    expect(
      screen.queryByRole('status', { name: 'Closed' }),
    ).not.toBeInTheDocument();
  });
});

describe('SessionNode card styling', () => {
  it('applies no color transition to the card, so the hover highlight is instant', () => {
    // Hover feedback is a "respond now" affordance: a `transition-colors` on
    // the card would animate the hover-in/out border change over Tailwind's
    // default 150 ms, making the highlight visibly lag the cursor (most
    // noticeable on WebKitGTK). The card must carry no color transition so the
    // hover and focused-state border/background changes apply immediately.
    renderNode({});

    const card = screen.getByTestId('session-card');
    expect(card.className).not.toContain('transition-colors');
  });
});

describe('SessionNode provider marker', () => {
  it('tints the kebab trigger in the Claude hue and names the provider', () => {
    // The shared `item` fixture runs on Claude.
    renderNode({});

    // The kebab trigger doubles as the card's provider marker: its resting
    // text color is the provider hue instead of the default subtle gray.
    const trigger = screen.getByRole('button', {
      name: /^Session actions for .* \(Claude Code session\)$/,
    });
    expect(trigger.className).toContain('text-provider-claude');
    expect(trigger.className).not.toContain('text-provider-codex');
  });

  it('tints the kebab trigger in the Codex hue for a Codex session', () => {
    renderNode({
      item: {
        ...item,
        session: { ...item.session, provider: 'codex' },
      },
    });

    const trigger = screen.getByRole('button', {
      name: /^Session actions for .* \(Codex session\)$/,
    });
    expect(trigger.className).toContain('text-provider-codex');
    expect(trigger.className).not.toContain('text-provider-claude');
  });
});

describe('SessionNode kebab menu', () => {
  // jsdom does not implement `navigator.clipboard`, so install a stub holding a
  // `vi.fn()` writeText. `configurable: true` lets afterAll restore the original
  // descriptor cleanly.
  const writeText = vi.fn<(text: string) => Promise<void>>();
  const originalClipboard = Object.getOwnPropertyDescriptor(
    navigator,
    'clipboard',
  );
  beforeAll(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    });
  });
  afterAll(() => {
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      // The property did not exist before — drop the stub.
      delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  });
  beforeEach(() => {
    writeText.mockReset();
    writeText.mockResolvedValue(undefined);
  });

  it('exposes both "Copy session ID" and "Close" while the session is open', () => {
    renderNode({});

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );

    expect(
      screen.getByRole('menuitem', { name: 'Copy session ID' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: 'Close' }),
    ).toBeInTheDocument();
  });

  it('opens the menu when the mouse rests on the kebab', () => {
    renderNode({});

    const trigger = screen.getByRole('button', { name: /Session actions for/ });
    fireEvent.pointerEnter(trigger.parentElement as HTMLElement, {
      pointerType: 'mouse',
    });

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByRole('menuitem', { name: 'Copy session ID' }),
    ).toBeInTheDocument();
  });

  it('swaps "Close" for "Remove" when the session is closed', () => {
    // The menu trigger must still be enabled for a closed session — copying the
    // id is useful regardless of whether the session is running. A closed
    // session has nothing to close, but it is the one state it can be removed
    // in, so the destructive slot holds `Remove` instead.
    renderNode({ item: { ...item, open: false } });

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );

    expect(
      screen.getByRole('menuitem', { name: 'Copy session ID' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: 'Close' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: 'Remove' }),
    ).toBeInTheDocument();
  });

  it('offers exactly one of "Close" and "Remove" in every session state', () => {
    // The two items are gated on opposite conditions, so a card can never show
    // both (offering to remove a live session) nor neither (a card with no way
    // off the list). Asserted across all three states a card can be in.
    const states: ReadonlyArray<[string, SessionListItem, 'Close' | 'Remove']> =
      [
        ['open', item, 'Close'],
        ['spawning', spawningItem, 'Close'],
        ['closed', { ...item, open: false }, 'Remove'],
      ];
    for (const [name, node, offered] of states) {
      const hidden = offered === 'Close' ? 'Remove' : 'Close';
      const { unmount } = renderNode({ item: node });
      fireEvent.click(
        screen.getByRole('button', { name: /Session actions for/ }),
      );
      expect(
        screen.getByRole('menuitem', { name: offered }),
        `a ${name} session offers ${offered}`,
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('menuitem', { name: hidden }),
        `a ${name} session does not offer ${hidden}`,
      ).not.toBeInTheDocument();
      unmount();
    }
  });

  it('issues a delete request for the session when "Remove" is picked', async () => {
    // `Remove` drops Delta's rows for the session, so the click must reach
    // `DELETE /api/sessions/{id}` with this session's id — and with no
    // confirmation step in between.
    const removed = vi.fn<(id: string) => void>();
    server.use(
      http.delete<{ id: string }>('*/api/sessions/:id', ({ params }) => {
        removed(params.id);
        return HttpResponse.json({ removed: [], kept: [] });
      }),
    );
    renderNode({ item: { ...item, open: false } });

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));

    await waitFor(() => expect(removed).toHaveBeenCalledWith(item.session.id));
  });

  it('says that work on disk was kept after a removal', async () => {
    // The only on-screen result of a successful `Remove` is the card
    // disappearing, which under a red menu item reads as the work being gone.
    // The snackbar is what corrects that: it says that only a worktree and
    // branch holding no work were removed, rather than describe the rows that
    // went.
    server.use(
      http.delete(
        '*/api/sessions/:id',
        () => HttpResponse.json({ removed: [], kept: [] }),
      ),
    );
    renderNode({ item: { ...item, open: false } });

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));

    await waitFor(() =>
      expect(useNotificationStore.getState().notifications).toEqual([
        {
          id: expect.any(Number),
          tone: 'info',
          title: 'Session removed',
          detail:
            'Its worktree and branch were removed only if Delta created them and they held no uncommitted or unmerged work; anything that did is kept.',
        },
      ]),
    );
  });

  it('names a removed clone of Delta\'s in the removal notice', async () => {
    server.use(
      http.delete('*/api/sessions/:id', () =>
        HttpResponse.json({
          removed: [
            { kind: 'worktree', target: '/home/u/.delta/worktrees/x7c1-delta-sess-1' },
            { kind: 'clone', target: '/home/u/.delta/repos/x7c1/delta' },
            { kind: 'trust_entry', target: '/home/u/.delta/repos/x7c1/delta' },
          ],
          kept: [],
        }),
      ),
    );
    renderNode({ item: { ...item, open: false } });

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));

    await waitFor(() =>
      expect(useNotificationStore.getState().notifications).toEqual([
        expect.objectContaining({
          title: 'Session removed',
          detail: expect.stringMatching(/kept\. Removed the clone of x7c1\/delta\.$/),
        }),
      ]),
    );
  });

  it('names a kept clone of Delta\'s with why in the removal notice', async () => {
    server.use(
      http.delete('*/api/sessions/:id', () =>
        HttpResponse.json({
          removed: [],
          kept: [
            {
              session_id: item.session.id,
              kind: 'clone',
              target: '/home/u/.delta/repos/x7c1/delta',
              reason: 'unpushed_commits',
              detail: null,
            },
          ],
        }),
      ),
    );
    renderNode({ item: { ...item, open: false } });

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));

    await waitFor(() =>
      expect(useNotificationStore.getState().notifications).toEqual([
        expect.objectContaining({
          detail: expect.stringMatching(
            /kept\. Kept the clone of x7c1\/delta at \/home\/u\/\.delta\/repos\/x7c1\/delta: it has commits not pushed to any remote\.$/,
          ),
        }),
      ]),
    );
  });

  it('reports a refused removal in the snackbar', async () => {
    // A card another tab reopened still shows `Remove`, and the server refuses
    // it. The menu has closed by then and the card stays put, so without the
    // snackbar the click would produce nothing at all — and the line must say
    // what state the session is in, not which code carried the refusal.
    server.use(
      http.delete('*/api/sessions/:id', () =>
        HttpResponse.json(
          { error: 'session is open: sess-1', code: 'session_open' },
          { status: 409 },
        ),
      ),
    );
    renderNode({ item: { ...item, open: false } });

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));

    await waitFor(() =>
      expect(useNotificationStore.getState().notifications).toEqual([
        {
          id: expect.any(Number),
          tone: 'error',
          title: 'Could not remove the session',
          detail: 'It is open again. Close it first, then remove it.',
        },
      ]),
    );
  });

  it('offers "Close" while the session is still starting, and it cancels the launch', async () => {
    // A starting session is not `open` — nothing is bound to it yet — but it
    // must still be closable: that is what cancels a launch that has wedged,
    // and without it the amber card has no way out. The request is the same
    // endpoint a bound session's Close hits; the server decides which outcome
    // it gets.
    const closed = vi.fn<(id: string) => void>();
    server.use(
      http.post<{ id: string }>('*/api/sessions/:id/close', ({ params }) => {
        closed(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderNode({ item: spawningItem });

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );

    expect(
      screen.getByRole('menuitem', { name: 'Copy session ID' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close' }));

    await waitFor(() =>
      expect(closed).toHaveBeenCalledWith(spawningItem.session.id),
    );
  });

  it('writes the session id to the clipboard when "Copy session ID" is picked', () => {
    renderNode({});

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Copy session ID' }),
    );

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(item.session.id);
  });

  it('issues a close request for the session when "Close" is picked', async () => {
    // The close mutation is now wired inside the row (previously an `onClose`
    // prop), so assert the click reaches `POST /api/sessions/{id}/close` with
    // this session's id.
    const closed = vi.fn<(id: string) => void>();
    server.use(
      http.post<{ id: string }>('*/api/sessions/:id/close', ({ params }) => {
        closed(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderNode({});

    fireEvent.click(
      screen.getByRole('button', { name: /Session actions for/ }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close' }));

    await waitFor(() => expect(closed).toHaveBeenCalledWith(item.session.id));
  });
});

describe('SessionNode focus', () => {
  it('focuses the session and activates its main thread when the card header is clicked', () => {
    // Focus is now driven inside the row (previously an `onFocus` prop): the
    // header click focuses the session and selects its main thread — the main
    // thread is not listed in the tree, so the header is how you reach it.
    renderNode({});

    fireEvent.click(screen.getByTestId('session-node'));

    const nav = useNavStore.getState();
    expect(nav.focusedSessionId).toBe(item.session.id);
    expect(nav.activeThreadId).toBe(item.main_thread_id);
  });
});
