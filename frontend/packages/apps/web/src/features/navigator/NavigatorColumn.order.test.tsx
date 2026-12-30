/**
 * The order of the navigator's open sessions: in the order they were opened,
 * so a session started or resumed is placed below every open one — in the
 * expanded list and in the collapsed rail alike — and the cards and tiles
 * already there keep their places; and the scroll that brings that session
 * into view when the open sessions do not fit.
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
  vi,
} from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiClient } from '@delta/api-client';
import type { SessionListItem } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { useLiveStore } from '../../store/liveStore';
import { useNavStore } from '../../store/navStore';
import type { SpawnItem } from '../../store/live/spawnsSlice';
import { NavigatorColumn } from './NavigatorColumn';
import { makeItem, server } from './NavigatorPane.testkit';

// jsdom lays out nothing, so whether the list brings a card into view is
// checked as the call the pane makes to its virtualizer. The real virtualizer
// stays in place; its `scrollToIndex` is only recorded on the way.
const { virtualizerScrolls } = vi.hoisted(() => ({
  virtualizerScrolls: [] as number[],
}));
vi.mock('@tanstack/react-virtual', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-virtual')>();
  const wrapped = new WeakSet<object>();
  const useVirtualizer: typeof actual.useVirtualizer = (options) => {
    const virtualizer = actual.useVirtualizer(options);
    if (!wrapped.has(virtualizer)) {
      wrapped.add(virtualizer);
      const scrollToIndex = virtualizer.scrollToIndex;
      virtualizer.scrollToIndex = (index, scrollOptions) => {
        virtualizerScrolls.push(index);
        scrollToIndex(index, scrollOptions);
      };
    }
    return virtualizer;
  };
  return { ...actual, useVirtualizer };
});

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

const initialNav = useNavStore.getState();
const initialLive = useLiveStore.getState();
beforeEach(() => {
  useNavStore.setState(initialNav, true);
  useLiveStore.setState(initialLive, true);
  virtualizerScrolls.length = 0;
});
afterEach(() => server.resetHandlers());

/** Each fixture session's main thread id, distinct across them. */
let nextThreadId = 1000;

/** An open session, opened on the given day of January 2026. */
function openSession(id: string, day: number): SessionListItem {
  const item = makeItem(id, nextThreadId++);
  item.session = { ...item.session, opened_at: openedOn(day) };
  return item;
}

/** A launch in flight: listed among the open sessions, not open yet. */
function startingSession(id: string, day: number): SessionListItem {
  const item = openSession(id, day);
  item.open = false;
  item.session = { ...item.session, status: 'spawning' };
  return item;
}

/** A launch that ended without binding: a closed session to the server. */
function failedSession(id: string, day: number): SessionListItem {
  const item = startingSession(id, day);
  item.session = { ...item.session, status: 'failed' };
  return item;
}

/** A closed session, opened long before every open one. */
function closedSession(id: string): SessionListItem {
  const item = openSession(id, 0);
  item.open = false;
  item.session = { ...item.session, status: 'ended' };
  return item;
}

/** As a closed session is listed once resumed on the given day. */
function resumed(item: SessionListItem, day: number): SessionListItem {
  return {
    ...item,
    open: true,
    session: { ...item.session, status: 'active', opened_at: openedOn(day) },
  };
}

function openedOn(day: number): string {
  return `2026-01-${String(day + 1).padStart(2, '0')}T00:00:00.000Z`;
}

/** The launch this window tracks for `sessionId`, as the spawn registry holds it. */
function trackedLaunch(
  sessionId: string,
  status: SpawnItem['status'],
): SpawnItem {
  return {
    sessionId,
    threadId: 999,
    text: 'first message',
    firstSendId: 1,
    workdir: '/projects/app',
    launchOptionIds: [],
    provider: 'claude',
    worktree: null,
    pullRequestNumber: null,
    status,
  };
}

function renderColumn(sessions: SessionListItem[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  const column = (list: SessionListItem[]) => (
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <NavigatorColumn
          sessions={list}
          hasMoreSessions={false}
          isLoadingMoreSessions={false}
          onLoadMoreSessions={() => {}}
        />
      </ApiProvider>
    </QueryClientProvider>
  );
  const result = render(column(sessions));
  /** Re-render with a new session list, as a refetch would. */
  return (list: SessionListItem[]) => result.rerender(column(list));
}

/** The session ids of the expanded list's mounted cards, top to bottom. */
function cardIds(): string[] {
  return screen
    .getAllByTestId('session-card')
    .map((card) => card.dataset.sessionId ?? '?');
}

/** The session ids of the collapsed rail's tiles, top to bottom. */
function tileIds(): string[] {
  return within(screen.getByTestId('navigator-rail'))
    .getAllByRole('listitem')
    .map((tile) => tile.dataset.sessionId ?? '?');
}

const a = openSession('a', 1);
const b = openSession('b', 2);
const c = openSession('c', 3);
const x = closedSession('x');
const y = closedSession('y');

describe.each([
  { view: 'the expanded list', collapsed: false, shown: cardIds },
  { view: 'the collapsed rail', collapsed: true, shown: tileIds },
])('the open sessions in $view', ({ collapsed, shown }) => {
  // The rail leaves out closed sessions that are not focused.
  const visible = (ids: string[], closed = ['x', 'y']) =>
    collapsed ? ids.filter((id) => !closed.includes(id)) : ids;

  beforeEach(() => {
    useNavStore.setState({ navigatorCollapsed: collapsed });
  });

  it('places a launching session below the open ones, and keeps it there once it binds', () => {
    const setSessions = renderColumn([a, b, c, x, y]);
    expect(shown()).toEqual(visible(['a', 'b', 'c', 'x', 'y']));

    // The launch is accepted: the server lists it after the open sessions.
    useLiveStore.setState({ spawns: [trackedLaunch('n', 'spawning')] });
    setSessions([a, b, c, startingSession('n', 4), x, y]);
    expect(shown()).toEqual(visible(['a', 'b', 'c', 'n', 'x', 'y']));

    // It binds: the registry lets the launch go, and the row is open.
    useLiveStore.setState({ spawns: [] });
    setSessions([a, b, c, openSession('n', 4), x, y]);
    expect(shown()).toEqual(visible(['a', 'b', 'c', 'n', 'x', 'y']));
  });

  it('keeps a launch that failed among the open sessions, where it was', () => {
    useNavStore.setState({ focusedSessionId: 'n' });
    useLiveStore.setState({ spawns: [trackedLaunch('n', 'spawning')] });
    const setSessions = renderColumn([a, b, startingSession('n', 3), x, y]);
    expect(shown()).toEqual(visible(['a', 'b', 'n', 'x', 'y']));

    // The server lists a failed launch among the closed sessions; a session
    // opened after it is listed below it either way.
    useLiveStore.setState({ spawns: [trackedLaunch('n', 'failed')] });
    setSessions([a, b, openSession('m', 4), x, failedSession('n', 3), y]);
    expect(shown()).toEqual(visible(['a', 'b', 'n', 'm', 'x', 'y']));
  });

  it('places a resumed session below the open ones, not back at its old place', () => {
    const setSessions = renderColumn([a, b, c, x, y]);

    setSessions([a, b, c, resumed(y, 4), x]);

    expect(shown()).toEqual(visible(['a', 'b', 'c', 'y', 'x'], ['x']));
  });
});

describe('the open sessions while the pointer holds the order', () => {
  const hold = () =>
    fireEvent.pointerEnter(screen.getByTestId('sessions-list'), {
      pointerType: 'mouse',
    });

  it('places a launching session below the held open ones, not below the closed ones', () => {
    const setSessions = renderColumn([a, b, c, x, y]);
    hold();

    useLiveStore.setState({ spawns: [trackedLaunch('n', 'spawning')] });
    setSessions([a, b, c, startingSession('n', 4), x, y]);
    expect(cardIds()).toEqual(['a', 'b', 'c', 'n', 'x', 'y']);

    useLiveStore.setState({ spawns: [trackedLaunch('n', 'failed')] });
    setSessions([a, b, c, x, failedSession('n', 4), y]);
    expect(cardIds()).toEqual(['a', 'b', 'c', 'n', 'x', 'y']);
  });

  it('moves a resumed session up below the held open ones', () => {
    const setSessions = renderColumn([a, b, c, x, y]);
    hold();

    setSessions([a, b, c, resumed(y, 4), x]);

    expect(cardIds()).toEqual(['a', 'b', 'c', 'y', 'x']);
  });

  it('keeps a session that closes where it was until the pointer leaves', () => {
    const setSessions = renderColumn([a, b, c, x, y]);
    hold();

    const closedB = { ...b, open: false, session: { ...b.session, status: 'ended' as const } };
    setSessions([a, c, closedB, x, y]);
    expect(cardIds()).toEqual(['a', 'b', 'c', 'x', 'y']);

    fireEvent.pointerLeave(screen.getByTestId('sessions-list'), {
      pointerType: 'mouse',
    });
    expect(cardIds()).toEqual(['a', 'c', 'b', 'x', 'y']);
  });
});

describe('bringing a session started or resumed into view', () => {
  // More open sessions than the windowed list renders in jsdom's viewport,
  // and than the rail's column could show.
  const many = Array.from({ length: 40 }, (_, index) =>
    openSession(`open-${String(index).padStart(2, '0')}`, 1),
  );

  it('scrolls the expanded list to the card of a launch, and not as the list first fills', () => {
    const setSessions = renderColumn(many);
    expect(virtualizerScrolls).toEqual([]);

    setSessions([...many, startingSession('n', 2), x]);

    expect(virtualizerScrolls).toEqual([40]);
  });

  it('scrolls the expanded list to the card of a resumed session', () => {
    const setSessions = renderColumn([...many, x, y]);

    setSessions([...many, resumed(y, 2), x]);

    expect(virtualizerScrolls).toEqual([40]);
  });

  it('does not scroll when sessions only advance, close or load further down', () => {
    const setSessions = renderColumn([...many, x]);

    setSessions([...many.slice(1), x, closedSession('older')]);

    expect(virtualizerScrolls).toEqual([]);
  });

  it('scrolls the collapsed rail to the tile of a launch or a resumed session', () => {
    useNavStore.setState({ navigatorCollapsed: true });
    // jsdom has no `scrollIntoView`; record which tile asks for it.
    const scrolled: string[] = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset.sessionId ?? '?');
    };
    try {
      const setSessions = renderColumn([...many, x]);
      expect(scrolled).toEqual([]);

      setSessions([...many, startingSession('n', 2), x]);
      expect(scrolled).toEqual(['n']);

      setSessions([...many, startingSession('n', 2), resumed(x, 3)]);
      expect(scrolled).toEqual(['n', 'x']);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }
  });
});
