/**
 * The board in the right pane: the Board button beside the window toggles, the
 * board taking the pane over the terminal while the terminal stays mounted
 * (and attached) under it, and the terminal coming back when the board closes.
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
import { MAIN_THREAD_ID, SESSION_ID } from '@delta/api-mocks';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import {
  renderScreen,
  resetWorkspaceState,
  server,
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

  it('opens the board over the terminal, keeping the terminal mounted under it', async () => {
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
