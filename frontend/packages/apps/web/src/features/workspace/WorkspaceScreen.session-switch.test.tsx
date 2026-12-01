/**
 * Ctrl+Tab / Ctrl+Shift+Tab in the desktop shell reopen the thread a session
 * was left on, through the workspace's own active-thread reconciliation, and
 * never by way of the session's main thread.
 *
 * Shared fixtures live in WorkspaceScreen.testkit.tsx.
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
import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import {
  BRANCH_THREAD_ID,
  MAIN_THREAD_ID,
  SESSION_2_MAIN_THREAD_ID,
  SESSION_ID,
  SESSION_ID_2,
  mockThreads,
} from '@delta/api-mocks';
import { queryKeys } from '@delta/api-client';
import type { QueryClient } from '@tanstack/react-query';
import { LINUX_SHELL } from '../../shell';
import { useNavStore } from '../../store/navStore';
import {
  renderScreen,
  resetWorkspaceState,
  server,
  singleSessionList,
  stubMatchMedia,
} from './WorkspaceScreen.testkit';

vi.mock('../../data/useSessionEvents', () => ({
  useSessionEvents: () => {},
}));
vi.mock('../terminal/TerminalPane', () => ({
  TerminalPane: () => null,
}));
vi.mock('../comms/CommsLogPane', () => ({
  CommsLogPane: () => null,
}));

beforeAll(stubMatchMedia);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  delete document.documentElement.dataset.shell;
});
afterAll(() => server.close());

/** Session A (with the sub-thread) listed above session B. */
function listBothSessions() {
  const a = singleSessionList(SESSION_ID, 'claude', MAIN_THREAD_ID).sessions[0];
  const b = singleSessionList(SESSION_ID_2, 'claude', SESSION_2_MAIN_THREAD_ID)
    .sessions[0];
  server.use(
    http.get('*/api/sessions', () =>
      HttpResponse.json({ sessions: [a, b], next_cursor: null }),
    ),
  );
}

/** Dispatch a Ctrl+Tab (or, with `shift`, Ctrl+Shift+Tab) keydown. */
function pressCtrlTab(shift = false) {
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Tab',
        code: 'Tab',
        ctrlKey: true,
        shiftKey: shift,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

/** Let pending effects and timers run, so a late reconcile would show. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
}

function nav() {
  return useNavStore.getState();
}

/** Every value `activeThreadId` takes from now on, in order. */
function recordActiveThreads(): { values: (number | null)[]; stop: () => void } {
  const values: (number | null)[] = [];
  const stop = useNavStore.subscribe((state, prev) => {
    if (state.activeThreadId !== prev.activeThreadId) {
      values.push(state.activeThreadId);
    }
  });
  return { values, stop };
}

/** Render with A focused on its sub-thread, and wait for the list. */
async function renderOnSubThreadOfA(): Promise<QueryClient> {
  listBothSessions();
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    activeThreadId: BRANCH_THREAD_ID,
  });
  const { queryClient } = renderScreen();
  await screen.findAllByTestId('session-card');
  await waitFor(() =>
    expect(
      queryClient.getQueryState(queryKeys.sessionThreads(SESSION_ID))?.status,
    ).toBe('success'),
  );
  expect(nav().activeThreadId).toBe(BRANCH_THREAD_ID);
  return queryClient;
}

/** Move to B with Ctrl+Tab and wait for B to settle on its main thread. */
async function ctrlTabToB() {
  pressCtrlTab();
  expect(nav().focusedSessionId).toBe(SESSION_ID_2);
  await waitFor(() =>
    expect(nav().activeThreadId).toBe(SESSION_2_MAIN_THREAD_ID),
  );
}

describe('WorkspaceScreen session switch shortcut', () => {
  beforeEach(() => {
    resetWorkspaceState();
    useNavStore.setState({ lastThreadBySession: {} });
    document.documentElement.dataset.shell = LINUX_SHELL;
  });

  it('reopens the sub-thread of A after Ctrl+Tab to B and Ctrl+Shift+Tab back', async () => {
    await renderOnSubThreadOfA();
    await ctrlTabToB();

    pressCtrlTab(true);
    expect(nav().focusedSessionId).toBe(SESSION_ID);
    expect(nav().activeThreadId).toBe(BRANCH_THREAD_ID);
    // The workspace's reconciliation leaves it there.
    await settle();
    expect(nav().activeThreadId).toBe(BRANCH_THREAD_ID);
  });

  it("never passes through A's main on the way back, with A's threads loading and then loaded", async () => {
    const queryClient = await renderOnSubThreadOfA();
    await ctrlTabToB();

    // Hold A's threads request until the test lets it go, and leave A's cache
    // holding a stale tree without the sub-thread (as a list page seeded
    // before the branch would), marked stale so returning to A refetches it.
    // While the request is held the threads in hand do not name the restored
    // thread, so only the reconcile's wait for the fetch keeps it from
    // falling back to main.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requested = false;
    server.use(
      http.get('*/api/sessions/:id/threads', async ({ params }) => {
        if (params.id !== SESSION_ID) {
          return undefined;
        }
        requested = true;
        await gate;
        return HttpResponse.json({ threads: mockThreads });
      }),
    );
    act(() => {
      queryClient.setQueryData(queryKeys.sessionThreads(SESSION_ID), {
        threads: mockThreads.filter((t) => t.id === MAIN_THREAD_ID),
      });
    });
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.sessionThreads(SESSION_ID),
        refetchType: 'none',
      }),
    );

    const recorded = recordActiveThreads();
    pressCtrlTab(true);
    await waitFor(() => expect(requested).toBe(true));
    expect(
      queryClient.getQueryState(queryKeys.sessionThreads(SESSION_ID))
        ?.fetchStatus,
    ).toBe('fetching');
    expect(nav().activeThreadId).toBe(BRANCH_THREAD_ID);

    release();
    await waitFor(() =>
      expect(
        queryClient.getQueryState(queryKeys.sessionThreads(SESSION_ID))
          ?.fetchStatus,
      ).toBe('idle'),
    );
    await settle();
    recorded.stop();

    expect(nav().activeThreadId).toBe(BRANCH_THREAD_ID);
    expect(recorded.values).toEqual([BRANCH_THREAD_ID]);
    expect(recorded.values).not.toContain(MAIN_THREAD_ID);
  });

  it('restores on Ctrl+Tab a thread remembered when A was left by a card click', async () => {
    await renderOnSubThreadOfA();
    // Leave A by a navigator card click (the focus change a click makes).
    act(() => nav().setFocusedSession(SESSION_ID_2));
    await waitFor(() =>
      expect(nav().activeThreadId).toBe(SESSION_2_MAIN_THREAD_ID),
    );

    pressCtrlTab(true);
    expect(nav().focusedSessionId).toBe(SESSION_ID);
    expect(nav().activeThreadId).toBe(BRANCH_THREAD_ID);
  });

  it("opens A's main on a card click or a cancelled new session, despite the remembered sub-thread", async () => {
    await renderOnSubThreadOfA();
    await ctrlTabToB();

    act(() => nav().setFocusedSession(SESSION_ID));
    await waitFor(() => expect(nav().activeThreadId).toBe(MAIN_THREAD_ID));

    act(() => nav().setActiveThread(BRANCH_THREAD_ID));
    act(() => nav().startNewSession());
    act(() => nav().cancelNewSession());
    expect(nav().focusedSessionId).toBe(SESSION_ID);
    await waitFor(() => expect(nav().activeThreadId).toBe(MAIN_THREAD_ID));
  });

  it("ends on A's main when the remembered thread is no longer among A's threads", async () => {
    const queryClient = await renderOnSubThreadOfA();
    await ctrlTabToB();

    // The sub-thread is gone from A by the time the user comes back.
    const mainOnly = mockThreads.filter((t) => t.id === MAIN_THREAD_ID);
    server.use(
      http.get('*/api/sessions/:id/threads', ({ params }) =>
        params.id === SESSION_ID
          ? HttpResponse.json({ threads: mainOnly })
          : undefined,
      ),
    );
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.sessionThreads(SESSION_ID),
        refetchType: 'none',
      }),
    );

    pressCtrlTab(true);
    expect(nav().focusedSessionId).toBe(SESSION_ID);
    await waitFor(() => expect(nav().activeThreadId).toBe(MAIN_THREAD_ID));
  });

  it('opens main on Ctrl+Tab into a session with nothing remembered', async () => {
    await renderOnSubThreadOfA();
    expect(nav().lastThreadBySession[SESSION_ID_2]).toBeUndefined();

    pressCtrlTab();
    expect(nav().focusedSessionId).toBe(SESSION_ID_2);
    await waitFor(() =>
      expect(nav().activeThreadId).toBe(SESSION_2_MAIN_THREAD_ID),
    );
  });
});
