/**
 * The session rows: the running indicator, the thread trees the list carries,
 * the order held under the pointer, and the settings entry. Where a session
 * started or resumed is placed is in NavigatorColumn.order.test.tsx.
 *
 * Shared fixtures live in NavigatorPane.testkit.tsx.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { SESSION_ID } from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { SessionListItem } from '@delta/wire-gen';
import { useLiveStore } from '../../store/liveStore';
import { useNavStore } from '../../store/navStore';
import { useComposerStore } from '../../store/composerStore';
import { makeItem, renderPane, server } from './NavigatorPane.testkit';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('NavigatorPane per-session running indicator', () => {
  beforeEach(() => {
    useLiveStore.setState({
      connection: 'open',
      notices: {},
      runningThreads: {},
      unread: {},
    });
    useNavStore.setState({ focusedSessionId: null, activeThreadId: null });
    useComposerStore.setState({ newSessionWorkdir: null });
  });

  it('shows the running indicator only on the session with an in-flight turn', () => {
    // Only the first session has an active turn.
    useLiveStore.setState({ runningThreads: { [SESSION_ID]: { 1: true } } });

    renderPane();

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // The active session's row shows the indicator; the idle one does not.
    expect(
      within(rows[0]).queryByTestId('session-running'),
    ).toBeInTheDocument();
    expect(
      within(rows[1]).queryByTestId('session-running'),
    ).not.toBeInTheDocument();
    // Exactly one row carries the indicator overall.
    expect(screen.getAllByTestId('session-running')).toHaveLength(1);
  });

  it('lights the running indicator from a turn_started that names no send, on a session that is not focused', () => {
    // A turn no send started — a background-task notification after `Stop`,
    // or a prompt typed into the pane — is still announced, with neither a
    // send id nor a matched line. The session is not focused, so no sends
    // fetch re-seeds the flag: the event alone must light its row.
    renderPane();
    expect(screen.queryByTestId('session-running')).not.toBeInTheDocument();

    act(() => {
      useLiveStore.getState().applyEvent({
        kind: 'turn_started',
        session_id: SESSION_ID,
        send_id: null,
        thread_id: 1,
        matched_uuid: null,
      });
    });

    const rows = screen.getAllByRole('listitem');
    expect(
      within(rows[0]).queryByTestId('session-running'),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('session-running')).toHaveLength(1);
  });

  it('shows no running indicator when no session has an in-flight turn', () => {
    renderPane();

    expect(screen.queryByTestId('session-running')).not.toBeInTheDocument();
  });

  it('renders no global footer running indicator', () => {
    // The footer spinner used to appear whenever any turn was in flight; it has
    // been replaced by the per-row indicator above.
    useLiveStore.setState({ runningThreads: { [SESSION_ID]: { 1: true } } });

    renderPane();

    // The only "running" text now lives inside a per-session row (the
    // visually-hidden label), never as a standalone footer spinner.
    const runningRows = screen.getAllByTestId('session-running');
    expect(runningRows).toHaveLength(1);
  });
});

describe('NavigatorPane thread trees from the session list', () => {
  /** A list item for `id` whose threads are its trunk plus `branches`. */
  function itemWithBranches(
    id: string,
    mainThreadId: number,
    branches: string[],
  ): SessionListItem {
    const item = makeItem(id, mainThreadId);
    return {
      ...item,
      threads: [
        ...item.threads,
        ...branches.map((title, index) => ({
          id: mainThreadId + index + 1,
          session_id: id,
          title,
          parent_thread_id: mainThreadId,
          root_message_uuid: `${id}-root-${index}`,
          locator_quote: null,
          created_at: '2026-01-01T00:00:00Z',
          last_activity_at: null,
        })),
      ],
    };
  }

  beforeEach(() => {
    useLiveStore.setState({
      connection: 'open',
      notices: {},
      runningThreads: {},
      unread: {},
      spawns: [],
    });
    useNavStore.setState({ focusedSessionId: null, activeThreadId: null });
    useComposerStore.setState({ newSessionWorkdir: null });
  });

  it("draws every row's sub-thread tree from the list without requesting any session's threads", async () => {
    const listed = [
      itemWithBranches('tree-a', 10, ['alpha one', 'alpha two']),
      itemWithBranches('tree-b', 20, ['beta one']),
      itemWithBranches('tree-c', 30, ['gamma one']),
    ];
    const threadRequests: string[] = [];
    server.use(
      http.get('*/api/sessions', () =>
        HttpResponse.json({ sessions: listed, next_cursor: null }),
      ),
      http.get('*/api/sessions/:id/threads', ({ params }) => {
        threadRequests.push(String(params.id));
        return HttpResponse.json({ threads: [] });
      }),
    );
    const page = await new ApiClient({
      baseUrl: 'http://localhost',
    }).getSessions({});

    const { unmount } = renderPane(page.sessions);

    // Each row shows its own sub-threads, and only its own.
    const rowOf = (repo: string) =>
      screen
        .getAllByRole('listitem')
        .find((row) => row.textContent?.includes(repo)) as HTMLElement;
    for (const [repo, mine, others] of [
      ['dev/tree-a', ['alpha one', 'alpha two'], ['beta one', 'gamma one']],
      ['dev/tree-b', ['beta one'], ['alpha one', 'gamma one']],
      ['dev/tree-c', ['gamma one'], ['alpha one', 'beta one']],
    ] as const) {
      for (const title of mine) {
        expect(within(rowOf(repo)).getByText(title)).toBeInTheDocument();
      }
      for (const title of others) {
        expect(within(rowOf(repo)).queryByText(title)).not.toBeInTheDocument();
      }
    }

    // Rows mounting again (as an unfocused row does when it scrolls back into
    // view) read the list too.
    unmount();
    renderPane(page.sessions);
    expect(screen.getByText('beta one')).toBeInTheDocument();

    // Give any request a row might have started time to reach the server.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(threadRequests).toEqual([]);
  });
});

describe('NavigatorPane order under the pointer', () => {
  const first = makeItem('first-session', 101);
  const second = makeItem('second-session', 102);

  /** The repo names of the mounted cards, top to bottom. */
  function renderedNames(): string[] {
    return screen
      .getAllByRole('listitem')
      .map((row) =>
        row.textContent?.includes('dev/first-session') ? 'first' : 'second',
      );
  }

  beforeEach(() => {
    useLiveStore.setState({
      connection: 'open',
      notices: {},
      runningThreads: {},
      unread: {},
      spawns: [],
    });
    useNavStore.setState({ focusedSessionId: null, activeThreadId: null });
  });

  it('keeps the cards in place while the mouse is over the list, and reorders once it leaves', () => {
    const pane = renderPane([first, second]);
    const list = screen.getByTestId('sessions-list');

    fireEvent.pointerEnter(list, { pointerType: 'mouse' });
    // The live order changes: the second session is listed first.
    pane.setSessions([second, first]);
    expect(renderedNames()).toEqual(['first', 'second']);

    fireEvent.pointerLeave(list, { pointerType: 'mouse' });
    expect(renderedNames()).toEqual(['second', 'first']);
  });

  it('adds a session listed under the pointer below the held cards', () => {
    const pane = renderPane([first]);
    const list = screen.getByTestId('sessions-list');

    fireEvent.pointerEnter(list, { pointerType: 'mouse' });
    pane.setSessions([second, first]);

    expect(renderedNames()).toEqual(['first', 'second']);
  });

  it('does not hold the order for touch input', () => {
    const pane = renderPane([first, second]);
    const list = screen.getByTestId('sessions-list');

    fireEvent.pointerEnter(list, { pointerType: 'touch' });
    pane.setSessions([second, first]);

    expect(renderedNames()).toEqual(['second', 'first']);
  });
});

describe('NavigatorPane settings entry', () => {
  beforeEach(() => {
    useLiveStore.setState({
      connection: 'open',
      notices: {},
      runningThreads: {},
      rateLimits: {},
    });
    useNavStore.setState({ settingsOpen: false });
  });

  it('opens the settings overlay when the footer entry is clicked', () => {
    renderPane();

    const entry = screen.getByTestId('settings-entry');
    expect(entry).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(entry);

    expect(useNavStore.getState().settingsOpen).toBe(true);
  });

  it('marks the entry pressed while the settings overlay is open', () => {
    useNavStore.setState({ settingsOpen: true });

    renderPane();

    expect(screen.getByTestId('settings-entry')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
