/**
 * The board pane: the Board button beside the window toggles; on small
 * screens, the board covering the terminal overlay while the terminal stays
 * mounted (and attached) under it, and the terminal coming back when the board
 * closes; on large screens, the board as its own column left of the terminal,
 * each opened and closed on its own.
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
import userEvent from '@testing-library/user-event';
import {
  MAIN_THREAD_ID,
  SESSION_4_MAIN_THREAD_ID,
  SESSION_ID,
  SESSION_ID_4,
} from '@delta/api-mocks';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import {
  renderScreen,
  resetWorkspaceState,
  server,
  stubLargeScreen,
  stubMatchMedia,
  useSingleSessionOfProvider,
} from './WorkspaceScreen.testkit';

vi.mock('../../data/useSessionEvents', () => ({
  useSessionEvents: () => {},
}));

// The terminal pane, reduced to what this suite asks of it: how often it
// mounted (a pane that was only hidden is not rebuilt) and whether it is shown
// or covered.
const { terminalPaneMounts } = vi.hoisted(() => ({
  terminalPaneMounts: { count: 0 },
}));
vi.mock('../terminal/TerminalPane', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  return {
    TerminalPane: ({
      hidden,
      covered,
    }: {
      hidden?: boolean;
      covered?: boolean;
    }) => {
      useEffect(() => {
        terminalPaneMounts.count += 1;
      }, []);
      return (
        <div
          data-testid="terminal-pane"
          data-hidden={String(hidden ?? false)}
          data-covered={String(covered ?? false)}
        />
      );
    },
  };
});

// The board pane is loaded lazily and draws with React Flow; its own suite
// (`BoardPane.test.tsx`) covers what it shows. Here the question is only where
// the workspace mounts it.
vi.mock('../board/BoardPane', () => ({
  BoardPane: ({ sessionId }: { sessionId: string }) => (
    <div data-testid="board-pane" data-session-id={sessionId} />
  ),
}));

// The comms log opens a `/comms` WebSocket, as meaningless in jsdom as the
// terminal's attach; here the question is only where the workspace mounts it.
vi.mock('../comms/CommsLogPane', () => ({
  CommsLogPane: () => <div data-testid="comms-pane" />,
}));

beforeAll(stubMatchMedia);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('WorkspaceScreen board pane', () => {
  beforeEach(() => {
    resetWorkspaceState();
    terminalPaneMounts.count = 0;
  });

  it('offers the Board button beside the Terminal button', async () => {
    useNavStore.setState({ focusedSessionId: SESSION_ID });
    useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

    renderScreen();

    const board = await screen.findByTestId('board-toggle');
    expect(board).toHaveTextContent('Board');
    expect(screen.getByTestId('terminal-toggle')).toBeInTheDocument();
  });

  it('on a small screen, opens the board over the terminal, keeping the terminal mounted under it', async () => {
    useNavStore.setState({
      focusedSessionId: SESSION_ID,
      terminalOpenBySession: { [SESSION_ID]: true },
    });
    useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

    renderScreen();
    const terminal = await screen.findByTestId('terminal-pane');
    expect(terminal.parentElement).not.toHaveClass('hidden');

    await userEvent.click(await screen.findByTestId('board-toggle'));

    const board = await screen.findByTestId('board-pane');
    expect(board).toHaveAttribute('data-session-id', SESSION_ID);
    expect(useNavStore.getState().boardOpenBySession[SESSION_ID]).toBe(true);
    // Still the same mounted terminal, out of sight and still attached.
    expect(screen.getByTestId('terminal-pane')).toBe(terminal);
    expect(terminal.parentElement).toHaveClass('hidden');
    expect(terminal).toHaveAttribute('data-covered', 'true');
    expect(terminal).toHaveAttribute('data-hidden', 'false');
    // The board holds the pane: no buttons while it is up.
    expect(screen.queryByTestId('board-toggle')).not.toBeInTheDocument();

    act(() => useNavStore.getState().setBoardOpen(false));

    await waitFor(() =>
      expect(screen.queryByTestId('board-pane')).not.toBeInTheDocument(),
    );
    expect(terminal.parentElement).not.toHaveClass('hidden');
    expect(terminal).toHaveAttribute('data-covered', 'false');
    expect(terminalPaneMounts.count).toBe(1);
  });

  it('keeps the board open per session', async () => {
    useNavStore.setState({
      focusedSessionId: SESSION_ID,
      boardOpenBySession: { [SESSION_ID]: true },
    });
    useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

    renderScreen();
    expect(await screen.findByTestId('board-pane')).toBeInTheDocument();

    act(() => useNavStore.getState().startNewSession());

    await waitFor(() =>
      expect(screen.queryByTestId('board-pane')).not.toBeInTheDocument(),
    );
    expect(useNavStore.getState().focusedSessionId).toBe(NEW_SESSION_FOCUS);
    // The new-session screen has no session, so no boards to open.
    expect(screen.queryByTestId('board-toggle')).not.toBeInTheDocument();
  });
});

describe('WorkspaceScreen board column on a large screen', () => {
  beforeEach(() => {
    stubLargeScreen();
    resetWorkspaceState();
    terminalPaneMounts.count = 0;
  });
  afterEach(stubMatchMedia);

  /** Whether `left` comes before `right` in document order. */
  function precedes(left: Element, right: Element): boolean {
    return (
      (left.compareDocumentPosition(right) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
      0
    );
  }

  it('shows the board beside the terminal, to its left, when both are open', async () => {
    useNavStore.setState({
      focusedSessionId: SESSION_ID,
      terminalOpenBySession: { [SESSION_ID]: true },
      boardOpenBySession: { [SESSION_ID]: true },
    });
    useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

    renderScreen();

    const board = await screen.findByTestId('board-pane');
    const terminal = screen.getByTestId('terminal-pane');
    expect(terminal.parentElement).not.toHaveClass('hidden');
    expect(screen.getByTestId('window-column')).not.toHaveClass('hidden');
    expect(terminal).toHaveAttribute('data-covered', 'false');
    expect(precedes(board, terminal)).toBe(true);
    // Each column has its own handle and its own width.
    expect(
      screen.getByRole('separator', { name: 'Resize board' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('separator', { name: 'Resize terminal' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('board-column').style.width).toBe(
      `${useNavStore.getState().boardWidth}px`,
    );
    expect(screen.getByTestId('window-column').style.width).toBe(
      `${useNavStore.getState().terminalWidth}px`,
    );
  });

  it('opens the board without hiding the terminal, and closing it leaves the terminal', async () => {
    useNavStore.setState({
      focusedSessionId: SESSION_ID,
      terminalOpenBySession: { [SESSION_ID]: true },
    });
    useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

    renderScreen();
    const terminal = await screen.findByTestId('terminal-pane');

    await userEvent.click(await screen.findByTestId('board-toggle'));

    expect(await screen.findByTestId('board-pane')).toBeInTheDocument();
    expect(screen.getByTestId('terminal-pane')).toBe(terminal);
    expect(terminal.parentElement).not.toHaveClass('hidden');
    expect(terminal).toHaveAttribute('data-covered', 'false');

    act(() => useNavStore.getState().setBoardOpen(false));

    await waitFor(() =>
      expect(screen.queryByTestId('board-pane')).not.toBeInTheDocument(),
    );
    expect(terminal.parentElement).not.toHaveClass('hidden');
    expect(screen.getByTestId('window-column')).not.toHaveClass('hidden');
    expect(terminalPaneMounts.count).toBe(1);
  });

  it('closes the terminal and leaves the board', async () => {
    useNavStore.setState({
      focusedSessionId: SESSION_ID,
      terminalOpenBySession: { [SESSION_ID]: true },
      boardOpenBySession: { [SESSION_ID]: true },
    });
    useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

    renderScreen();
    const terminal = await screen.findByTestId('terminal-pane');
    expect(await screen.findByTestId('board-pane')).toBeInTheDocument();

    act(() => useNavStore.getState().setTerminalOpen(false));

    await waitFor(() =>
      expect(screen.getByTestId('window-column')).toHaveClass('hidden'),
    );
    expect(screen.getByTestId('board-pane')).toBeInTheDocument();
    // The terminal can be reopened while the board is up.
    expect(screen.getByTestId('terminal-toggle')).toBeInTheDocument();
    expect(screen.queryByTestId('board-toggle')).not.toBeInTheDocument();
    // Still the same mounted pane, only hidden.
    expect(screen.getByTestId('terminal-pane')).toBe(terminal);
    expect(terminalPaneMounts.count).toBe(1);
  });

  it('shows the board beside the comms log, to its left, for a headless provider', async () => {
    useNavStore.setState({
      focusedSessionId: SESSION_ID_4,
      commsOpen: true,
      boardOpenBySession: { [SESSION_ID_4]: true },
    });
    useSingleSessionOfProvider(SESSION_ID_4, 'codex', SESSION_4_MAIN_THREAD_ID);

    renderScreen();

    const board = await screen.findByTestId('board-pane');
    const comms = await screen.findByTestId('comms-pane');
    expect(screen.getByTestId('window-column')).not.toHaveClass('hidden');
    expect(precedes(board, comms)).toBe(true);
  });

  it('shows the board alone', async () => {
    useNavStore.setState({
      focusedSessionId: SESSION_ID,
      terminalOpenBySession: { [SESSION_ID]: false },
      boardOpenBySession: { [SESSION_ID]: true },
    });
    useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

    renderScreen();

    expect(await screen.findByTestId('board-pane')).toBeInTheDocument();
    expect(screen.getByTestId('window-column')).toHaveClass('hidden');
    expect(
      screen.queryByRole('separator', { name: 'Resize terminal' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('terminal-toggle')).toBeInTheDocument();
  });

  it('shows the terminal alone', async () => {
    useNavStore.setState({
      focusedSessionId: SESSION_ID,
      terminalOpenBySession: { [SESSION_ID]: true },
    });
    useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

    renderScreen();

    const terminal = await screen.findByTestId('terminal-pane');
    expect(terminal.parentElement).not.toHaveClass('hidden');
    expect(screen.queryByTestId('board-column')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('separator', { name: 'Resize board' }),
    ).not.toBeInTheDocument();
    expect(await screen.findByTestId('board-toggle')).toBeInTheDocument();
  });
});
