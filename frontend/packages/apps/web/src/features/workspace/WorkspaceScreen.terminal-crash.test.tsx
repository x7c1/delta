/**
 * The terminal pane crashing: the workspace around it stays usable.
 *
 * Shared fixtures live in WorkspaceScreen.testkit.tsx.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { MAIN_THREAD_ID, SESSION_ID } from '@delta/api-mocks';
import { useNavStore } from '../../store/navStore';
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
vi.mock('../terminal/TerminalPane', () => ({
  TerminalPane: () => {
    throw new Error('attach failed');
  },
}));

beforeAll(stubMatchMedia);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(resetWorkspaceState);
afterEach(() => server.resetHandlers());
afterEach(() => vi.restoreAllMocks());
afterAll(() => server.close());

it('shows the terminal fallback and keeps the conversation', async () => {
  // React and the reporter both write the crash to the console.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    terminalOpenBySession: { [SESSION_ID]: true },
  });
  useSingleSessionOfProvider(SESSION_ID, 'claude', MAIN_THREAD_ID);

  renderScreen();

  expect(
    await screen.findByText(/The terminal could not be displayed/),
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Close terminal' })).toBeInTheDocument();
  // The composer, whichever placeholder it shows.
  expect(await screen.findByPlaceholderText(/./)).toBeInTheDocument();
});
