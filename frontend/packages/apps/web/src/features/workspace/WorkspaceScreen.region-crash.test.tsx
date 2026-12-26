/**
 * A region of the workspace crashing: its notice takes its place alone, the
 * crash is reported once, and trying again renders the region.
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
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  MAIN_THREAD_ID,
  SESSION_ID,
  SESSION_ID_4,
  SESSION_4_MAIN_THREAD_ID,
} from '@delta/api-mocks';
import { consoleSink } from '../../reporting/consoleSink';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import {
  renderScreen,
  resetWorkspaceState,
  server,
  stubLargeScreen,
  useSingleSessionOfProvider,
} from './WorkspaceScreen.testkit';

vi.mock('../../data/useSessionEvents', () => ({ useSessionEvents: () => {} }));
vi.mock('../../reporting/consoleSink', () => ({ consoleSink: vi.fn() }));

/** The regions whose content throws, and whether the board's code loads. */
const broken = vi.hoisted(() => ({ regions: new Set<string>(), boardLoads: true }));

/** Stands in for a region's content: throws while the region is broken. */
const part = vi.hoisted(() => (region: string) => () => {
  if (broken.regions.has(region)) {
    throw new Error(`${region} crashed`);
  }
  return <div data-testid={`${region}-content`} />;
});
vi.mock('../navigator/NavigatorColumn', () => ({
  NavigatorColumn: part('region.session-list'),
}));
vi.mock('../transcript/TranscriptPane', () => ({
  TranscriptPane: part('region.conversation'),
}));
vi.mock('../terminal/TerminalPane', () => ({
  TerminalPane: part('region.terminal'),
}));
vi.mock('../comms/CommsLogPane', () => ({ CommsLogPane: part('region.comms') }));
vi.mock('../settings/SettingsView', () => ({ SettingsView: part('region.settings') }));
vi.mock('../board/BoardPane', () => ({
  get BoardPane() {
    if (!broken.boardLoads) {
      throw new Error('the code did not load');
    }
    return part('region.board');
  },
}));

beforeAll(stubLargeScreen);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetWorkspaceState();
  broken.regions.clear();
  broken.boardLoads = true;
  vi.mocked(consoleSink).mockClear();
  // React writes a caught crash to the console.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => server.resetHandlers());
afterEach(() => vi.restoreAllMocks());
afterAll(() => server.close());

const reported = () =>
  vi.mocked(consoleSink).mock.calls.map(([{ operation }]) => operation);

/** Show a session with every pane its provider has, and the settings. */
function openEverything(provider: 'claude' | 'codex') {
  const [id, thread] =
    provider === 'claude'
      ? [SESSION_ID, MAIN_THREAD_ID]
      : [SESSION_ID_4, SESSION_4_MAIN_THREAD_ID];
  useNavStore.setState({
    focusedSessionId: id,
    activeThreadId: thread,
    terminalOpenBySession: { [id]: true },
    boardOpenBySession: { [id]: true },
    commsOpen: true,
    settingsOpen: true,
  });
  useSingleSessionOfProvider(id, provider, thread);
}

const SHOWN = {
  claude: [
    'region.session-list',
    'region.conversation',
    'region.board',
    'region.terminal',
    'region.settings',
  ],
  codex: ['region.session-list', 'region.conversation', 'region.board', 'region.comms'],
};

describe('a crashed region', () => {
  it.each([
    ['region.session-list', 'The session list', 'claude', false],
    ['region.conversation', 'The conversation', 'claude', false],
    ['region.board', 'The board', 'claude', true],
    ['region.terminal', 'The terminal', 'claude', true],
    ['region.comms', 'The comms log', 'codex', true],
    ['region.settings', 'The settings', 'claude', true],
  ] as const)(
    '%s shows its notice alone, is reported once and can be tried again',
    async (region, name, provider, closable) => {
      openEverything(provider);
      broken.regions.add(region);
      renderScreen();

      expect(await screen.findByText(`${name} could not be displayed.`)).toBeInTheDocument();
      const notice = screen.getByTestId('region-notice');
      expect(notice).toHaveTextContent('The rest of the app still works.');
      for (const other of SHOWN[provider].filter((shown) => shown !== region)) {
        expect(await screen.findByTestId(`${other}-content`)).toBeInTheDocument();
      }
      expect(reported()).toEqual([region]);
      expect(within(notice).queryByRole('button', { name: 'Close' }) !== null).toBe(
        closable,
      );

      broken.regions.clear();
      await userEvent.click(within(notice).getByRole('button', { name: 'Try again' }));
      expect(await screen.findByTestId(`${region}-content`)).toBeInTheDocument();
      expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();
    },
  );

  it.each([
    ['region.board', 'claude'],
    ['region.terminal', 'claude'],
    ['region.comms', 'codex'],
    ['region.settings', 'claude'],
  ] as const)('%s can be closed from its notice', async (region, provider) => {
    openEverything(provider);
    broken.regions.add(region);
    renderScreen();

    // Closed for good: rendering it again would show the notice again.
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
    const { terminalOpenBySession, boardOpenBySession, commsOpen, settingsOpen } =
      useNavStore.getState();
    const id = provider === 'claude' ? SESSION_ID : SESSION_ID_4;
    expect({
      'region.board': boardOpenBySession[id] ?? false,
      'region.terminal': terminalOpenBySession[id],
      'region.comms': commsOpen,
      'region.settings': settingsOpen,
    }[region]).toBe(false);
    if (region === 'region.board') {
      expect(screen.queryByTestId('board-column')).not.toBeInTheDocument();
    }
  });

  it('leaves the buttons for the other panes when the conversation is down', async () => {
    broken.regions.add('region.conversation');
    openEverything('claude');
    useNavStore.setState({
      terminalOpenBySession: { [SESSION_ID]: false },
      boardOpenBySession: {},
      settingsOpen: false,
    });
    renderScreen();
    await screen.findByText('The conversation could not be displayed.');

    await userEvent.click(await screen.findByTestId('terminal-toggle'));
    expect(await screen.findByTestId('region.terminal-content')).toBeVisible();
    await userEvent.click(screen.getByTestId('board-toggle'));
    expect(await screen.findByTestId('region.board-content')).toBeInTheDocument();
  });

  it('leaves the comms log’s button when the conversation is down', async () => {
    broken.regions.add('region.conversation');
    openEverything('codex');
    useNavStore.setState({ commsOpen: false, settingsOpen: false });
    renderScreen();

    await userEvent.click(await screen.findByTestId('comms-toggle'));
    expect(await screen.findByTestId('region.comms-content')).toBeInTheDocument();
  });

  it('leaves a new session and the settings when the session list is down', async () => {
    broken.regions.add('region.session-list');
    openEverything('claude');
    useNavStore.setState({ settingsOpen: false });
    renderScreen();
    await screen.findByText('The session list could not be displayed.');

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(useNavStore.getState().settingsOpen).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'New session' }));
    expect(useNavStore.getState().focusedSessionId).toBe(NEW_SESSION_FOCUS);
  });

  it('says that it failed again when trying again crashes too', async () => {
    broken.regions.add('region.board');
    openEverything('claude');
    renderScreen();
    await screen.findByText('The board could not be displayed.');
    expect(screen.queryByText('It failed again.')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('It failed again.')).toBeInTheDocument();
  });

  it('is rendered again when another session is focused', async () => {
    openEverything('claude');
    broken.regions.add('region.conversation');
    renderScreen();
    await screen.findByText('The conversation could not be displayed.');

    broken.regions.clear();
    act(() => useNavStore.getState().setFocusedSession(NEW_SESSION_FOCUS));

    expect(await screen.findByTestId('region.conversation-content')).toBeInTheDocument();
  });
});
