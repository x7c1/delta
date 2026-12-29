/**
 * The navigator collapsed to its rail: the toggle, the list that floats out
 * under the pointer, and the state each tile shows.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiClient } from '@delta/api-client';
import type { SessionListItem } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { useLiveStore } from '../../store/liveStore';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import { NavigatorColumn } from './NavigatorColumn';
import { makeItem, server } from './NavigatorPane.testkit';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

const initialNav = useNavStore.getState();
const initialLive = useLiveStore.getState();
beforeEach(() => {
  useNavStore.setState(initialNav, true);
  useLiveStore.setState(initialLive, true);
});
afterEach(() => {
  vi.useRealTimers();
  server.resetHandlers();
});

const alpha = makeItem('alpha', 101);
const beta = makeItem('beta', 102);

function renderColumn(sessions: SessionListItem[] = [alpha, beta]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={new ApiClient({ baseUrl: 'http://localhost' })}>
        <NavigatorColumn
          sessions={sessions}
          hasMoreSessions={false}
          isLoadingMoreSessions={false}
          onLoadMoreSessions={() => {}}
        />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

const collapse = () => screen.getByRole('button', { name: 'Collapse the session list' });
const keepOpen = () => screen.getByRole('button', { name: 'Keep the session list open' });
const list = () => screen.getByTestId('navigator-list');
const tiles = () => within(screen.getByTestId('navigator-rail')).getAllByRole('listitem');
const tile = (repository: string) =>
  within(screen.getByTestId('navigator-rail')).getByRole('button', {
    name: new RegExp(`, ${repository}(,|$)`),
  });

describe('collapsing the navigator', () => {
  it('is open at first, and each toggle takes the place of the other', () => {
    renderColumn();
    expect(screen.queryByTestId('navigator-rail')).toBeNull();

    fireEvent.click(collapse());
    expect(screen.getByTestId('navigator-rail')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Collapse the session list' })).toBeNull();
    expect(list().className).toContain('invisible');

    fireEvent.click(keepOpen());
    expect(screen.queryByTestId('navigator-rail')).toBeNull();
    expect(list().className).not.toContain('invisible');
  });

  it('hands the focus to the toggle that takes the place of the pressed one', () => {
    renderColumn();
    collapse().focus();
    fireEvent.click(collapse());
    expect(document.activeElement).toBe(keepOpen());
  });

  it('takes no focus when it is first drawn', () => {
    useNavStore.setState({ navigatorCollapsed: true });
    renderColumn();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('the floating list', () => {
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    useNavStore.setState({ navigatorCollapsed: true });
  });

  it('floats out once the pointer rests on the rail, and goes after it leaves', () => {
    renderColumn();
    const column = screen.getByTestId('navigator-column');

    fireEvent.pointerEnter(column, { pointerType: 'mouse' });
    expect(list().className).toContain('invisible');
    wait(200);
    expect(list().className).not.toContain('invisible');

    fireEvent.pointerLeave(column, { pointerType: 'mouse' });
    expect(list().className).not.toContain('invisible');
    wait(300);
    expect(list().className).toContain('invisible');
  });

  it('stays away when the pointer only crosses the rail', () => {
    renderColumn();
    const column = screen.getByTestId('navigator-column');
    fireEvent.pointerEnter(column, { pointerType: 'mouse' });
    wait(50);
    fireEvent.pointerLeave(column, { pointerType: 'mouse' });
    wait(1000);
    expect(list().className).toContain('invisible');
  });
});

describe('the foot of the rail', () => {
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const FIVE_HOURS = { duration_seconds: 18_000, used_percentage: 42, resets_at: null };

  beforeEach(() => {
    useNavStore.setState({ navigatorCollapsed: true, focusedSessionId: 'alpha' });
    useLiveStore.setState({ rateLimits: { claude: [FIVE_HOURS] } });
  });

  it("shows the focused session's usage, and opens the settings", () => {
    renderColumn();
    const fiveHours = screen.getByTestId('rail-rate-limit-5h');
    expect(fiveHours.textContent).toBe('5h');
    expect(fiveHours.title).toBe('5h rate limit: 42% used');
    expect(within(fiveHours).getByRole('meter').getAttribute('aria-valuetext')).toBe('42%');
    fireEvent.click(screen.getByTestId('rail-settings-entry'));
    expect(useNavStore.getState().settingsOpen).toBe(true);
  });

  it('names the providers on the new-session screen', () => {
    useNavStore.setState({ focusedSessionId: NEW_SESSION_FOCUS });
    useLiveStore.setState({ rateLimits: { claude: [FIVE_HOURS], codex: [FIVE_HOURS] } });
    renderColumn();
    expect(screen.getByTestId('rail-rate-limits-claude').textContent).toContain('Claude Code');
    expect(screen.getByTestId('rail-rate-limits-codex').textContent).toContain('Codex');
  });

  it('is not there while the list is open', () => {
    useNavStore.setState({ navigatorCollapsed: false });
    renderColumn();
    expect(screen.queryByTestId('rail-footer')).toBeNull();
  });

  it('keeps the list away under the pointer, and gives way to it elsewhere', () => {
    vi.useFakeTimers();
    renderColumn();
    const column = screen.getByTestId('navigator-column');
    const foot = screen.getByTestId('rail-footer');
    const content = screen.getByTestId('rail-footer-content');

    // From outside straight onto the foot: the column is entered first.
    fireEvent.pointerEnter(column, { pointerType: 'mouse' });
    fireEvent.pointerEnter(foot, { pointerType: 'mouse' });
    wait(1000);
    expect(list().className).toContain('invisible');
    expect(content.className).not.toContain('invisible');

    // Up onto the tiles.
    fireEvent.pointerLeave(foot, { pointerType: 'mouse', relatedTarget: column });
    wait(200);
    expect(list().className).not.toContain('invisible');
    expect(content.className).toContain('invisible');

    // And back down.
    fireEvent.pointerEnter(foot, { pointerType: 'mouse' });
    wait(300);
    expect(list().className).toContain('invisible');
    expect(content.className).not.toContain('invisible');
  });
});

describe('the rail tiles', () => {
  const askPermission = () =>
    useLiveStore.getState().applyEvent({
      kind: 'permission_requested',
      session_id: 'alpha',
      request_id: 1,
      tool_name: 'Bash',
      tool_input: '{}',
    });
  const askQuestion = () =>
    useLiveStore.getState().applyEvent({
      kind: 'question_asked',
      session_id: 'alpha',
      request_id: 2,
      thread_id: 101,
      tool_input: '{"questions":[]}',
    });

  beforeEach(() => useNavStore.setState({ navigatorCollapsed: true }));

  /** A sub-thread of alpha's, not shown on the rail. */
  const ALPHA_SUB_THREAD = 901;

  it("focuses a session with nothing remembered on its main thread", () => {
    renderColumn();
    expect(useNavStore.getState().lastThreadBySession).toEqual({});
    fireEvent.click(tile('beta'));
    expect(useNavStore.getState().focusedSessionId).toBe('beta');
    expect(useNavStore.getState().activeThreadId).toBe(102);
  });

  it('reopens the sub-thread a session was left on, never passing through its main', () => {
    useNavStore.setState({ focusedSessionId: 'alpha', activeThreadId: ALPHA_SUB_THREAD });
    renderColumn();
    fireEvent.click(tile('beta'));
    expect(useNavStore.getState().activeThreadId).toBe(102);

    const seen: (number | null)[] = [];
    const stop = useNavStore.subscribe((state, prev) => {
      if (state.activeThreadId !== prev.activeThreadId) {
        seen.push(state.activeThreadId);
      }
    });
    fireEvent.click(tile('alpha'));
    stop();
    expect(useNavStore.getState().focusedSessionId).toBe('alpha');
    expect(useNavStore.getState().activeThreadId).toBe(ALPHA_SUB_THREAD);
    expect(seen).toEqual([ALPHA_SUB_THREAD]);
  });

  it('leaves the thread being read active when the focused session is clicked', () => {
    useNavStore.setState({ focusedSessionId: 'alpha', activeThreadId: ALPHA_SUB_THREAD });
    renderColumn();
    fireEvent.click(tile('alpha'));
    expect(useNavStore.getState().focusedSessionId).toBe('alpha');
    expect(useNavStore.getState().activeThreadId).toBe(ALPHA_SUB_THREAD);
  });

  it.each([
    ['the expanded list', false],
    ['the list floated from the rail', true],
  ])('still opens main from a card in %s, despite a remembered sub-thread', (_, collapsed) => {
    useNavStore.setState({
      navigatorCollapsed: collapsed,
      focusedSessionId: 'beta',
      activeThreadId: 102,
      lastThreadBySession: { alpha: ALPHA_SUB_THREAD },
    });
    renderColumn();
    const alphaCard = within(list())
      .getAllByTestId('session-card')
      .find((card) => card.textContent?.includes('alpha'));
    expect(alphaCard).toBeDefined();
    fireEvent.click(within(alphaCard as HTMLElement).getByTestId('session-node'));
    expect(useNavStore.getState().focusedSessionId).toBe('alpha');
    expect(useNavStore.getState().activeThreadId).toBe(101);
  });

  it('marks a session that finished while away, until it is focused', () => {
    useLiveStore.setState({ unread: { 101: 1 } });
    renderColumn();
    expect(tile('alpha').dataset.state).toBe('unread');
    expect(tile('beta').dataset.state).toBeUndefined();

    fireEvent.click(tile('alpha'));
    expect(tile('alpha').dataset.state).toBeUndefined();
  });

  it('marks a session waiting for an answer, above its unread', () => {
    useLiveStore.setState({ unread: { 101: 1 } });
    renderColumn();
    act(askQuestion);
    expect(tile('alpha').dataset.state).toBe('awaiting an answer');
    expect(tile('alpha').textContent).toContain('!');
  });

  it('marks a session waiting for a permission', () => {
    renderColumn();
    act(askPermission);
    expect(tile('alpha').dataset.state).toBe('awaiting permission');
    expect(tile('alpha').textContent).toContain('!');
  });

  it('leaves out a closed session, unless it is focused or unread', () => {
    const closed = (item: SessionListItem): SessionListItem => ({
      ...item,
      open: false,
      session: { ...item.session, status: 'ended' },
    });
    renderColumn([alpha, closed(beta), closed(makeItem('gamma', 103))]);
    expect(tiles()).toHaveLength(1);

    act(() => useNavStore.setState({ focusedSessionId: 'beta' }));
    expect(tiles()).toHaveLength(2);

    act(() => useLiveStore.setState({ unread: { 103: 1 } }));
    expect(tiles()).toHaveLength(3);
  });
});

describe('a session waiting for the confirmation of its agent settings', () => {
  /** Alpha, started from a repository, stopped to ask about its branch. */
  const waiting: SessionListItem = {
    ...alpha,
    open: false,
    session: { ...alpha.session, status: 'spawning' },
    agent_settings_confirmation: {
      branch: 'feature',
      commit: '4f1c2e9',
      agent_config_changes: [],
    },
  };
  const card = (name: string) => {
    const found = within(list())
      .getAllByTestId('session-card')
      .find((candidate) => candidate.textContent?.includes(name));
    expect(found).toBeDefined();
    return found as HTMLElement;
  };

  it('is marked on its card in the open list', () => {
    renderColumn([waiting, beta]);
    expect(
      within(card('alpha')).getByTestId('session-agent-settings-badge'),
    ).toHaveTextContent('confirm');
    expect(
      within(card('beta')).queryByTestId('session-agent-settings-badge'),
    ).toBeNull();
  });

  it('is marked on its tile in the collapsed list, as a session waiting for the reader', () => {
    useNavStore.setState({ navigatorCollapsed: true });
    renderColumn([waiting, beta]);
    expect(tile('alpha').dataset.state).toBe('awaiting confirmation');
    expect(tile('alpha').textContent).toContain('!');
    expect(tile('beta').dataset.state).toBeUndefined();
  });
});
