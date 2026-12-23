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
import { useNavStore } from '../../store/navStore';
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

  it('focuses the session and its main thread', () => {
    renderColumn();
    fireEvent.click(tile('beta'));
    expect(useNavStore.getState().focusedSessionId).toBe('beta');
    expect(useNavStore.getState().activeThreadId).toBe(102);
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
