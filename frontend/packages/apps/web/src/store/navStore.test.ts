import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BOARD_WIDTH,
  DEFAULT_TERMINAL_WIDTH,
  NAV_STORAGE_KEY,
  NEW_SESSION_FOCUS,
  clampBoardWidth,
  clampTerminalWidth,
  isBoardOpen,
  isTerminalOpen,
  useNavStore,
} from './navStore';

afterEach(() => {
  vi.unstubAllGlobals();
  useNavStore.setState({
    terminalWidth: DEFAULT_TERMINAL_WIDTH,
    boardWidth: DEFAULT_BOARD_WIDTH,
    focusedSessionId: null,
    preNewSessionFocus: null,
    activeThreadId: null,
    activeThreadJumpTarget: null,
    lastThreadBySession: {},
    settingsOpen: false,
    navigatorCollapsed: false,
    terminalOpenBySession: {},
    terminalOpenWithoutSession: false,
    boardOpenBySession: {},
  });
});

describe('clampTerminalWidth', () => {
  it('keeps a value already inside the range', () => {
    expect(clampTerminalWidth(400, 2000)).toBe(400);
  });

  it('clamps below the minimum up to 280px', () => {
    expect(clampTerminalWidth(100, 2000)).toBe(280);
  });

  it('clamps above the maximum down to 720px on a wide viewport', () => {
    expect(clampTerminalWidth(5000, 4000)).toBe(720);
  });

  it('caps at 60% of the viewport when that is the tighter bound', () => {
    // 60% of 1000 = 600, which is below the 720 hard cap.
    expect(clampTerminalWidth(5000, 1000)).toBe(600);
  });

  it('never drops below the minimum even on tiny viewports', () => {
    // 60% of 300 = 180 < 280; the minimum still wins.
    expect(clampTerminalWidth(9999, 300)).toBe(280);
  });
});

describe('navStore.setTerminalWidth', () => {
  it('stores a clamped width using the current viewport', () => {
    vi.stubGlobal('window', { innerWidth: 2000 });
    useNavStore.getState().setTerminalWidth(100);
    expect(useNavStore.getState().terminalWidth).toBe(280);

    useNavStore.getState().setTerminalWidth(450);
    expect(useNavStore.getState().terminalWidth).toBe(450);
  });
});

describe('navStore persistence', () => {
  it('writes the focused session, active thread, and terminal layout to localStorage', () => {
    vi.stubGlobal('window', { innerWidth: 2000 });
    useNavStore.getState().setFocusedSession('sess-9');
    useNavStore.getState().setActiveThread(7);
    useNavStore.getState().setTerminalOpen(false);
    useNavStore.getState().setTerminalWidth(500);

    const raw = localStorage.getItem(NAV_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const persisted = JSON.parse(raw as string).state;
    expect(persisted.focusedSessionId).toBe('sess-9');
    expect(persisted.activeThreadId).toBe(7);
    expect(persisted.terminalOpenBySession).toEqual({ 'sess-9': false });
    expect(persisted).not.toHaveProperty('terminalOpen');
    expect(persisted.terminalWidth).toBe(500);
  });
});

describe('navStore.setFocusedSession', () => {
  it('clears the active thread when switching to a different session', () => {
    useNavStore.getState().setFocusedSession('sess-a');
    useNavStore.getState().setActiveThread(7);
    useNavStore.getState().setFocusedSession('sess-b');
    expect(useNavStore.getState().activeThreadId).toBeNull();
  });

  it('leaves the active thread intact when re-focusing the same session', () => {
    useNavStore.getState().setFocusedSession('sess-a');
    useNavStore.getState().setActiveThread(7);
    useNavStore.getState().setFocusedSession('sess-a');
    expect(useNavStore.getState().activeThreadId).toBe(7);
  });

  it('is a true no-op when re-focusing the same session with settings open', () => {
    // Re-asserting an unchanged focus is not navigation, so it carries none of
    // navigation's side effects — not even while the settings overlay is up.
    useNavStore.getState().setFocusedSession('sess-a');
    useNavStore.getState().setActiveThread(7);
    useNavStore.getState().openSettings();

    useNavStore.getState().setFocusedSession('sess-a');

    expect(useNavStore.getState().activeThreadId).toBe(7);
    expect(useNavStore.getState().settingsOpen).toBe(true);
  });
});

describe('navStore.reconcileFocusedSession', () => {
  it('moves focus and clears the active thread like a navigation', () => {
    useNavStore.getState().setFocusedSession('sess-a');
    useNavStore.getState().setActiveThread(7);

    useNavStore.getState().reconcileFocusedSession('sess-b');

    expect(useNavStore.getState().focusedSessionId).toBe('sess-b');
    expect(useNavStore.getState().activeThreadId).toBeNull();
  });

  it('leaves the settings overlay open', () => {
    // The workspace reconciles focus asynchronously (a spawn registering, a
    // stale persisted focus resolving). That is the app catching up with the
    // server, never the user navigating, so it must not dismiss a dialog the
    // user opened in the meantime.
    useNavStore.getState().openSettings();

    useNavStore.getState().reconcileFocusedSession('sess-a');

    expect(useNavStore.getState().focusedSessionId).toBe('sess-a');
    expect(useNavStore.getState().settingsOpen).toBe(true);
  });
});

describe('navStore.startNewSession', () => {
  it('stashes the current focus and enters the new-session state', () => {
    useNavStore.getState().setFocusedSession('sess-1');
    useNavStore.getState().setActiveThread(7);

    useNavStore.getState().startNewSession();

    expect(useNavStore.getState().focusedSessionId).toBe(NEW_SESSION_FOCUS);
    expect(useNavStore.getState().preNewSessionFocus).toBe('sess-1');
    expect(useNavStore.getState().activeThreadId).toBeNull();
  });

  it('does not overwrite the stashed focus when already in new-session', () => {
    useNavStore.getState().setFocusedSession('sess-1');
    useNavStore.getState().startNewSession();
    // A second entry (e.g. clicking "New" again) must keep the real previous
    // focus, not stash the sentinel.
    useNavStore.getState().startNewSession();

    expect(useNavStore.getState().preNewSessionFocus).toBe('sess-1');
    expect(useNavStore.getState().focusedSessionId).toBe(NEW_SESSION_FOCUS);
  });
});

describe('navStore.cancelNewSession', () => {
  it('restores a real previous session and clears the stash + active thread', () => {
    useNavStore.getState().setFocusedSession('sess-1');
    useNavStore.getState().startNewSession();
    useNavStore.getState().setActiveThread(9);

    useNavStore.getState().cancelNewSession();

    expect(useNavStore.getState().focusedSessionId).toBe('sess-1');
    expect(useNavStore.getState().preNewSessionFocus).toBeNull();
    expect(useNavStore.getState().activeThreadId).toBeNull();
  });

  it('is a no-op when the stashed focus is null (empty initial screen)', () => {
    useNavStore.setState({
      focusedSessionId: NEW_SESSION_FOCUS,
      preNewSessionFocus: null,
    });

    useNavStore.getState().cancelNewSession();

    expect(useNavStore.getState().focusedSessionId).toBe(NEW_SESSION_FOCUS);
    expect(useNavStore.getState().preNewSessionFocus).toBeNull();
  });

  it('is a no-op when the stashed focus is the new-session sentinel', () => {
    useNavStore.setState({
      focusedSessionId: NEW_SESSION_FOCUS,
      preNewSessionFocus: NEW_SESSION_FOCUS,
    });

    useNavStore.getState().cancelNewSession();

    expect(useNavStore.getState().focusedSessionId).toBe(NEW_SESSION_FOCUS);
    expect(useNavStore.getState().preNewSessionFocus).toBe(NEW_SESSION_FOCUS);
  });
});

describe('navStore settings overlay', () => {
  it('opens and closes the settings overlay', () => {
    expect(useNavStore.getState().settingsOpen).toBe(false);
    useNavStore.getState().openSettings();
    expect(useNavStore.getState().settingsOpen).toBe(true);
    useNavStore.getState().closeSettings();
    expect(useNavStore.getState().settingsOpen).toBe(false);
  });

  it('closes the settings overlay when a session is focused', () => {
    useNavStore.getState().openSettings();
    useNavStore.getState().setFocusedSession('sess-a');
    expect(useNavStore.getState().settingsOpen).toBe(false);
    expect(useNavStore.getState().focusedSessionId).toBe('sess-a');
  });

  it('closes the settings overlay when a new session starts', () => {
    useNavStore.getState().openSettings();
    useNavStore.getState().startNewSession();
    expect(useNavStore.getState().settingsOpen).toBe(false);
    expect(useNavStore.getState().focusedSessionId).toBe(NEW_SESSION_FOCUS);
  });
});

describe('navStore persistence (new-session intent)', () => {
  it('never persists preNewSessionFocus', () => {
    vi.stubGlobal('window', { innerWidth: 2000 });
    useNavStore.getState().setFocusedSession('sess-1');
    useNavStore.getState().startNewSession();

    const raw = localStorage.getItem(NAV_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const persisted = JSON.parse(raw as string).state;
    expect(persisted).not.toHaveProperty('preNewSessionFocus');
  });
});

describe('navStore active-thread jump intent', () => {
  it('setActiveThreadWithJumpTarget switches the thread and records the intent atomically', () => {
    useNavStore.getState().setActiveThreadWithJumpTarget(5, 'uuid-x');
    expect(useNavStore.getState().activeThreadId).toBe(5);
    expect(useNavStore.getState().activeThreadJumpTarget).toEqual({
      threadId: 5,
      targetUuid: 'uuid-x',
    });
  });

  it('setActiveThread clears any pending jump intent (plain navigation)', () => {
    useNavStore.getState().setActiveThreadWithJumpTarget(5, 'uuid-x');
    useNavStore.getState().setActiveThread(6);
    expect(useNavStore.getState().activeThreadId).toBe(6);
    expect(useNavStore.getState().activeThreadJumpTarget).toBeNull();
  });

  it('clearActiveThreadJumpTarget with no argument clears unconditionally', () => {
    useNavStore.getState().setActiveThreadWithJumpTarget(5, 'uuid-x');
    useNavStore.getState().clearActiveThreadJumpTarget();
    expect(useNavStore.getState().activeThreadJumpTarget).toBeNull();
  });

  it('clearActiveThreadJumpTarget only clears when the expected uuid still matches (no clobber of a newer jump)', () => {
    useNavStore.getState().setActiveThreadWithJumpTarget(5, 'first');
    // A newer jump replaces the intent before the earlier one settles.
    useNavStore.getState().setActiveThreadWithJumpTarget(6, 'second');
    // The earlier jump's settle callback must NOT clear the newer intent.
    useNavStore.getState().clearActiveThreadJumpTarget('first');
    expect(useNavStore.getState().activeThreadJumpTarget).toEqual({
      threadId: 6,
      targetUuid: 'second',
    });
    // The newer jump's own settle clears it.
    useNavStore.getState().clearActiveThreadJumpTarget('second');
    expect(useNavStore.getState().activeThreadJumpTarget).toBeNull();
  });

  it('does not persist the jump intent to localStorage', () => {
    vi.stubGlobal('window', { innerWidth: 2000 });
    useNavStore.getState().setActiveThreadWithJumpTarget(5, 'uuid-x');
    const raw = localStorage.getItem(NAV_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const persisted = JSON.parse(raw as string).state;
    expect(persisted).not.toHaveProperty('activeThreadJumpTarget');
  });
});

describe('navStore terminal open state', () => {
  const open = (isLargeScreen: boolean) =>
    isTerminalOpen(useNavStore.getState(), isLargeScreen);

  it('opens a session nobody has chosen for on the large layout, and closes it on the small one', () => {
    useNavStore.getState().setFocusedSession('sess-a');
    expect(open(true)).toBe(true);
    expect(open(false)).toBe(false);
  });

  it('keeps the new-session screen closed by default and on its own flag', () => {
    useNavStore.getState().startNewSession();
    expect(open(true)).toBe(false);
    useNavStore.getState().setTerminalOpen(true);
    expect(open(true)).toBe(true);
    expect(useNavStore.getState().terminalOpenBySession).toEqual({});
  });

  it('toggles the focused session from what the layout shows, leaving another session alone', () => {
    useNavStore.getState().setFocusedSession('sess-a');
    useNavStore.getState().toggleTerminal(true);
    expect(open(true)).toBe(false);

    useNavStore.getState().setFocusedSession('sess-b');
    expect(open(true)).toBe(true);
    useNavStore.getState().toggleTerminal(false);
    expect(open(false)).toBe(true);

    expect(useNavStore.getState().terminalOpenBySession).toEqual({
      'sess-a': false,
      'sess-b': true,
    });
  });

  it('carries an open new-session terminal over to the spawned session on the small layout', () => {
    useNavStore.getState().startNewSession();
    useNavStore.getState().setTerminalOpen(true);
    useNavStore.getState().carryNewSessionTerminalOver('sess-new');
    useNavStore.getState().reconcileFocusedSession('sess-new');
    expect(open(false)).toBe(true);
  });

  it('leaves a session spawned with the new-session terminal closed on the default', () => {
    useNavStore.getState().startNewSession();
    useNavStore.getState().carryNewSessionTerminalOver('sess-new');
    useNavStore.getState().reconcileFocusedSession('sess-new');
    expect(open(false)).toBe(false);
    // Nothing was recorded, so the large layout keeps its open default too.
    expect(open(true)).toBe(true);
    expect(useNavStore.getState().terminalOpenBySession).toEqual({});
  });

  it('does not overwrite a choice already recorded for the spawned session', () => {
    useNavStore.setState({
      terminalOpenWithoutSession: true,
      terminalOpenBySession: { 'sess-new': false },
    });
    useNavStore.getState().carryNewSessionTerminalOver('sess-new');
    expect(useNavStore.getState().terminalOpenBySession).toEqual({
      'sess-new': false,
    });
  });

  it('prunes the choices of sessions a refetched list no longer has', () => {
    useNavStore.setState({
      terminalOpenBySession: { 'sess-a': false, 'sess-b': true, 'sess-c': false },
    });
    useNavStore.getState().prunePaneChoices(['sess-b', 'sess-c', 'sess-d']);
    expect(useNavStore.getState().terminalOpenBySession).toEqual({
      'sess-b': true,
      'sess-c': false,
    });
  });

  it('leaves the record untouched when nothing is pruned', () => {
    const record = { 'sess-a': false };
    useNavStore.setState({ terminalOpenBySession: record });
    useNavStore.getState().prunePaneChoices(['sess-a', 'sess-b']);
    expect(useNavStore.getState().terminalOpenBySession).toBe(record);
  });

  it('rehydrates a stored record and ignores the old single flag', async () => {
    localStorage.setItem(
      NAV_STORAGE_KEY,
      JSON.stringify({
        state: {
          focusedSessionId: 'sess-b',
          terminalOpen: false,
          terminalOpenBySession: { 'sess-a': false, 'sess-x': 'yes' },
          terminalWidth: DEFAULT_TERMINAL_WIDTH,
        },
        version: 0,
      }),
    );
    await useNavStore.persist.rehydrate();

    const state = useNavStore.getState();
    expect(state.terminalOpenBySession).toEqual({ 'sess-a': false });
    expect(state).not.toHaveProperty('terminalOpen');
    // The old flag closed the terminal for everyone; it is not carried over,
    // so a session with no choice of its own still opens on the large layout.
    expect(open(true)).toBe(true);
    useNavStore.getState().setFocusedSession('sess-a');
    expect(open(true)).toBe(false);
  });
});

describe('navStore board pane', () => {
  const open = () => isBoardOpen(useNavStore.getState());

  it('opens and closes the board for the focused session only', () => {
    useNavStore.getState().setFocusedSession('sess-a');
    expect(open()).toBe(false);

    useNavStore.getState().setBoardOpen(true);
    expect(open()).toBe(true);
    useNavStore.getState().setFocusedSession('sess-b');
    expect(open()).toBe(false);
    useNavStore.getState().setFocusedSession('sess-a');
    expect(open()).toBe(true);

    useNavStore.getState().setBoardOpen(false);
    expect(open()).toBe(false);
  });

  it('has no board on the new-session screen', () => {
    useNavStore.getState().startNewSession();
    useNavStore.getState().setBoardOpen(true);

    expect(open()).toBe(false);
    expect(useNavStore.getState().boardOpenBySession).toEqual({});
  });

  it('prunes the board choices with the terminal ones', () => {
    useNavStore.setState({
      boardOpenBySession: { 'sess-a': true, 'sess-b': true },
    });
    useNavStore.getState().prunePaneChoices(['sess-b']);
    expect(useNavStore.getState().boardOpenBySession).toEqual({
      'sess-b': true,
    });
  });

  it('persists the board choices', () => {
    useNavStore.getState().setFocusedSession('sess-a');
    useNavStore.getState().setBoardOpen(true);

    const stored = JSON.parse(localStorage.getItem(NAV_STORAGE_KEY) ?? '{}');
    expect(stored.state.boardOpenBySession).toEqual({ 'sess-a': true });
  });

  it('restores the well-formed board choices', async () => {
    localStorage.setItem(
      NAV_STORAGE_KEY,
      JSON.stringify({
        state: { boardOpenBySession: { 'sess-a': true, 'sess-x': 'yes' } },
        version: 0,
      }),
    );
    await useNavStore.persist.rehydrate();

    expect(useNavStore.getState().boardOpenBySession).toEqual({
      'sess-a': true,
    });
  });
});

describe('navStore board width', () => {
  it('defaults wider than the terminal', () => {
    expect(useNavStore.getState().boardWidth).toBe(DEFAULT_BOARD_WIDTH);
    expect(DEFAULT_BOARD_WIDTH).toBeGreaterThan(DEFAULT_TERMINAL_WIDTH);
  });

  it('has a minimum and no maximum, whatever the viewport', () => {
    expect(clampBoardWidth(800)).toBe(800);
    expect(clampBoardWidth(100)).toBe(320);
    expect(clampBoardWidth(5000)).toBe(5000);

    vi.stubGlobal('window', { innerWidth: 1000 });
    useNavStore.getState().setBoardWidth(900);
    expect(useNavStore.getState().boardWidth).toBe(900);
    useNavStore.getState().setBoardWidth(10);
    expect(useNavStore.getState().boardWidth).toBe(320);
  });

  it('persists the board width', () => {
    useNavStore.getState().setBoardWidth(720);

    const stored = JSON.parse(localStorage.getItem(NAV_STORAGE_KEY) ?? '{}');
    expect(stored.state.boardWidth).toBe(720);
  });

  it('restores a stored board width, clamped', async () => {
    localStorage.setItem(
      NAV_STORAGE_KEY,
      JSON.stringify({ state: { boardWidth: 100 }, version: 0 }),
    );
    await useNavStore.persist.rehydrate();

    expect(useNavStore.getState().boardWidth).toBe(320);
  });

  it('defaults the board width when the stored state has none or a bad one', async () => {
    useNavStore.setState({ boardWidth: 900 });
    localStorage.setItem(
      NAV_STORAGE_KEY,
      JSON.stringify({
        state: { terminalWidth: DEFAULT_TERMINAL_WIDTH },
        version: 0,
      }),
    );
    await useNavStore.persist.rehydrate();
    expect(useNavStore.getState().boardWidth).toBe(DEFAULT_BOARD_WIDTH);

    useNavStore.setState({ boardWidth: 900 });
    localStorage.setItem(
      NAV_STORAGE_KEY,
      JSON.stringify({ state: { boardWidth: 'wide' }, version: 0 }),
    );
    await useNavStore.persist.rehydrate();
    expect(useNavStore.getState().boardWidth).toBe(DEFAULT_BOARD_WIDTH);
  });
});

describe('navStore remembered threads', () => {
  /** Focus `sessionId` with `threadId` active in it, as the workspace does. */
  function viewThread(sessionId: string, threadId: number) {
    useNavStore.getState().setFocusedSession(sessionId);
    useNavStore.getState().setActiveThread(threadId);
  }

  it('restores the thread a session was left on when the shortcut or a rail tile returns to it', () => {
    viewThread('a', 12);
    useNavStore.getState().switchSessionToLastThread('b');
    expect(useNavStore.getState().activeThreadId).toBeNull();
    useNavStore.getState().setActiveThread(20);

    useNavStore.getState().switchSessionToLastThread('a');
    expect(useNavStore.getState().focusedSessionId).toBe('a');
    expect(useNavStore.getState().activeThreadId).toBe(12);
  });

  it('remembers the thread whatever way the focus left the session', () => {
    const leave: Record<string, () => void> = {
      'a card click': () => useNavStore.getState().setFocusedSession('b'),
      'the workspace reconcile': () =>
        useNavStore.getState().reconcileFocusedSession('b'),
      'starting a new session': () =>
        useNavStore.getState().startNewSession(),
      'the shortcut or a rail tile': () =>
        useNavStore.getState().switchSessionToLastThread('b'),
    };
    for (const [way, leaveA] of Object.entries(leave)) {
      useNavStore.setState({ lastThreadBySession: {} });
      viewThread('a', 12);
      leaveA();
      expect(useNavStore.getState().lastThreadBySession, way).toEqual({
        a: 12,
      });
      useNavStore.getState().switchSessionToLastThread('a');
      expect(useNavStore.getState().activeThreadId, way).toBe(12);
    }
  });

  it('opens main (a null active thread) on a card click even with a thread remembered', () => {
    viewThread('a', 12);
    useNavStore.getState().setFocusedSession('b');
    useNavStore.getState().setFocusedSession('a');
    expect(useNavStore.getState().activeThreadId).toBeNull();
    expect(useNavStore.getState().lastThreadBySession).toEqual({ a: 12 });
  });

  it('opens main when a new session is cancelled back to a session with a thread remembered', () => {
    viewThread('a', 12);
    useNavStore.getState().startNewSession();
    useNavStore.getState().cancelNewSession();
    expect(useNavStore.getState().focusedSessionId).toBe('a');
    expect(useNavStore.getState().activeThreadId).toBeNull();
  });

  it('leaves the active thread for the workspace to set to main when nothing is remembered', () => {
    viewThread('a', 12);
    useNavStore.getState().switchSessionToLastThread('b');
    expect(useNavStore.getState().focusedSessionId).toBe('b');
    expect(useNavStore.getState().activeThreadId).toBeNull();
  });

  it('opens the fallback thread, when given, where nothing is remembered', () => {
    viewThread('a', 12);
    useNavStore.getState().switchSessionToLastThread('b', 20);
    expect(useNavStore.getState().focusedSessionId).toBe('b');
    expect(useNavStore.getState().activeThreadId).toBe(20);

    useNavStore.getState().switchSessionToLastThread('a', 10);
    expect(useNavStore.getState().activeThreadId).toBe(12);
  });

  it('clears the pending jump intent and closes the settings overlay on the shortcut or a rail tile', () => {
    viewThread('a', 12);
    useNavStore.getState().setFocusedSession('b');
    useNavStore.getState().setActiveThreadWithJumpTarget(21, 'uuid-x');
    useNavStore.getState().openSettings();

    useNavStore.getState().switchSessionToLastThread('a');
    expect(useNavStore.getState().activeThreadJumpTarget).toBeNull();
    expect(useNavStore.getState().settingsOpen).toBe(false);
    expect(useNavStore.getState().activeThreadId).toBe(12);
  });

  it('is a true no-op when the shortcut or a rail tile targets the focused session', () => {
    viewThread('a', 12);
    const before = useNavStore.getState();
    useNavStore.getState().switchSessionToLastThread('a');
    expect(useNavStore.getState()).toBe(before);
  });

  it('never writes the remembered threads to localStorage', () => {
    viewThread('a', 12);
    useNavStore.getState().switchSessionToLastThread('b');
    expect(useNavStore.getState().lastThreadBySession).toEqual({ a: 12 });

    const raw = localStorage.getItem(NAV_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const persisted = JSON.parse(raw as string).state;
    expect(persisted).not.toHaveProperty('lastThreadBySession');
    expect(JSON.stringify(persisted)).not.toContain('"a":12');
  });
});

describe('navStore.setNavigatorCollapsed', () => {
  it('is persisted, whatever the session', () => {
    useNavStore.getState().setNavigatorCollapsed(true);
    const stored = JSON.parse(localStorage.getItem(NAV_STORAGE_KEY) ?? '{}');
    expect(stored.state.navigatorCollapsed).toBe(true);
  });
});
