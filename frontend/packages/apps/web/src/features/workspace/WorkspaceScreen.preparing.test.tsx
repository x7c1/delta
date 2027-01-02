/**
 * A session started from a repository Delta has no clone of: it is
 * `preparing` while Delta clones the repository, and its screen says how far
 * the clone has got, until its launch starts or the clone fails.
 *
 * Driven against a fresh mock backend per case (`createMockApi`), whose own
 * events — the clone's progress, a failure, a cancelled start — reach the
 * workspace the way `useSessionEvents` would deliver them.
 *
 * Every case starts its session through the real submit path and then follows
 * it through several refetches of the paged session list, each re-rendering
 * the whole workspace. Beside a `make -j4 -O check` a single step — Close,
 * say, which shows its notice only after three refetches of the list — can
 * take over 2 s, and the first case's setup several times that. So the setup
 * is warmed up once and settled before each case goes on (see
 * `warmUpWorkspace` and `startPreparingSession`), and the waits are allowed
 * longer than the testing library's default second and the cases longer than
 * vitest's default 5 s: on a busy machine the steps are slow, not wrong.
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
import type { QueryClient } from '@tanstack/react-query';
import {
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { delay, http } from 'msw';
import {
  createMockApi,
  mockSpawnSessionId,
  type MockApi,
} from '@delta/api-mocks';
import { hasPendingSessionsRefetch } from '@delta/api-client';
import type { SendRequest } from '@delta/wire-gen';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import { useLiveStore } from '../../store/liveStore';
import { useNewSessionSend } from '../composer/useNewSessionSend';
import {
  deliverEvent,
  renderScreen,
  resetWorkspaceState,
  server,
  stubMatchMedia,
} from './WorkspaceScreen.testkit';

vi.mock('../../data/useSessionEvents', () => ({
  useSessionEvents: () => {},
}));
vi.mock('../terminal/TerminalPane', () => ({
  TerminalPane: ({ paneState }: { paneState: string }) => (
    <div data-testid="terminal-pane" data-pane-state={paneState} />
  ),
}));
vi.mock('../comms/CommsLogPane', () => ({
  CommsLogPane: () => <div data-testid="comms-pane" />,
}));

// See the file's comment: a wait covers the workspace's refetches and
// renders, which on a busy machine take longer than the default second.
configure({ asyncUtilTimeout: 5_000 });

/**
 * The time each case is given, in place of vitest's default 5 s: a case waits
 * for several steps (the setup's, then its own), each allowed the
 * `asyncUtilTimeout` above.
 */
const CASE_TIMEOUT_MS = 20_000;

beforeAll(stubMatchMedia);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeAll(warmUpWorkspace, CASE_TIMEOUT_MS);
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** The id the fresh mock backend gives the first session it starts. */
const PREPARING_ID = mockSpawnSessionId(1);

const START_LABEL = 'start from x7c1/delta';

/** A button that starts a session from `x7c1/delta` through the real submit path. */
function RepositorySender() {
  const send = useNewSessionSend();
  return (
    <button
      type="button"
      onClick={() =>
        void send({
          text: 'read the README',
          repository: { owner: 'x7c1', name: 'delta' },
          launchOptionIds: [],
          provider: 'claude',
          worktree: null,
          pullRequestNumber: null,
        })
      }
    >
      {START_LABEL}
    </button>
  );
}

/** Reset what a case's workspace leaves in the stores. */
function resetPreparingState(): void {
  resetWorkspaceState();
  useLiveStore.setState({ preparation: {}, sending: [], localSends: {} });
}

/**
 * Start a preparing session once and forget it, so that the first case does
 * not pay alone for the first render of the workspace, the new-session screen
 * and the preparing session's screen, which take several times as long as
 * any later one: on a busy machine, enough to run that case out of time.
 */
async function warmUpWorkspace(): Promise<void> {
  resetPreparingState();
  await startPreparingSession();
  cleanup();
  server.resetHandlers();
  resetPreparingState();
}

/**
 * Serve a fresh mock backend, render the workspace on the new-session screen,
 * and start a session from the repository, which the mock has no clone of.
 * Every `POST /api/sends` body is recorded in `sent`.
 *
 * Returns once the workspace has settled: the notice shows before the
 * session's sends and transcript have been fetched, and a fetch left running
 * would otherwise be paid for inside the case's own first wait.
 */
async function startPreparingSession(): Promise<{
  api: MockApi;
  queryClient: QueryClient;
  sent: SendRequest[];
}> {
  const api = createMockApi();
  const sent: SendRequest[] = [];
  server.use(
    // Records the body and falls through to the mock's own handler.
    http.post('*/api/sends', async ({ request }) => {
      sent.push((await request.clone().json()) as SendRequest);
    }),
    ...api.handlers,
  );
  useNavStore.setState({ focusedSessionId: NEW_SESSION_FOCUS });
  const { queryClient } = renderScreen(<RepositorySender />);
  api.onServerEvent((event) => deliverEvent(queryClient, event));

  fireEvent.click(await screen.findByRole('button', { name: START_LABEL }));
  await waitFor(() =>
    expect(useNavStore.getState().focusedSessionId).toBe(PREPARING_ID),
  );
  await screen.findByTestId('preparation-notice');
  await waitFor(() => {
    expect(queryClient.isFetching()).toBe(0);
    expect(queryClient.isMutating()).toBe(0);
    expect(hasPendingSessionsRefetch(queryClient)).toBe(false);
  });
  return { api, queryClient, sent };
}

/** The navigator card of the preparing session. */
function preparingCard(): HTMLElement {
  const card = screen
    .getAllByTestId('session-card')
    .find((candidate) =>
      within(candidate).queryByRole('status', { name: 'Starting' }),
    );
  if (card === undefined) {
    throw new Error('no session card shows a starting session');
  }
  return card;
}

describe('WorkspaceScreen: a session preparing its repository', { timeout: CASE_TIMEOUT_MS }, () => {
  beforeEach(resetPreparingState);

  it('is listed as starting and shows "Preparing owner/repo", then the clone’s phase and percentage', async () => {
    const { api, sent } = await startPreparingSession();

    expect(sent).toEqual([
      {
        new_session: true,
        text: 'read the README',
        repository: { owner: 'x7c1', name: 'delta' },
      },
    ]);
    expect(
      within(preparingCard()).getByRole('status', { name: 'Starting' }),
    ).toBeInTheDocument();
    const notice = screen.getByTestId('preparation-notice');
    expect(notice).toHaveTextContent('Preparing x7c1/delta');
    // No frame yet, so no phase and no percentage.
    expect(screen.queryByTestId('preparation-progress')).toBeNull();
    // The terminal is told the session is on its way up, not closed.
    expect(screen.getByTestId('terminal-pane')).toHaveAttribute(
      'data-pane-state',
      'preparing',
    );

    // A phase git counts rather than measures carries no percentage.
    api.reportPreparationProgress(PREPARING_ID, 'Enumerating objects');
    expect(screen.getByTestId('preparation-progress')).toHaveTextContent(
      /^— Enumerating objects$/,
    );

    api.reportPreparationProgress(PREPARING_ID, 'Receiving objects', 45);
    expect(screen.getByTestId('preparation-notice')).toHaveTextContent(
      'Preparing x7c1/delta — Receiving objects 45%',
    );
  });

  it('takes a send while it prepares and shows it queued', async () => {
    await startPreparingSession();

    const textarea = screen.getByPlaceholderText(
      'Message sends when the session is ready…',
    );
    fireEvent.change(textarea, { target: { value: 'and check the tests' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    // Both the first prompt and this one wait for the session, queued.
    await waitFor(() =>
      expect(
        screen.getAllByText('queued — sends when the session starts'),
      ).toHaveLength(2),
    );
    expect(screen.getByText('and check the tests')).toBeInTheDocument();
  });

  it('shows a starting session’s screen once the clone lands and the launch starts', async () => {
    const { api, queryClient } = await startPreparingSession();
    api.reportPreparationProgress(PREPARING_ID, 'Updating files', 100);

    // The server announces the launch starting (`preparation_finished`, which
    // the mock delivers), then the pane coming up; the refetch reads
    // `spawning`.
    api.launchPreparedSession(PREPARING_ID);
    const paneReady = {
      kind: 'spawn_pane_ready',
      session_id: PREPARING_ID,
      pane_token: 'delta-1',
    } as const;
    api.applyEvent(paneReady);
    deliverEvent(queryClient, paneReady);

    await waitFor(() =>
      expect(screen.queryByTestId('preparation-notice')).toBeNull(),
    );
    // Still starting: listed so, and the composer still waits for it.
    expect(
      within(preparingCard()).getByRole('status', { name: 'Starting' }),
    ).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText('Message sends when the session is ready…'),
    ).toBeInTheDocument();
  });

  it('drops the clone’s progress as soon as the session leaves preparing, before any refetch', async () => {
    const { api, queryClient } = await startPreparingSession();
    api.reportPreparationProgress(PREPARING_ID, 'Updating files', 100);
    expect(screen.getByTestId('preparation-progress')).toHaveTextContent(
      'Updating files 100%',
    );
    // From here the session list never answers, so nothing the page shows can
    // come from a refetch: the row it holds still says `preparing`.
    server.use(http.get('*/api/sessions', () => delay('infinite')));

    deliverEvent(queryClient, {
      kind: 'preparation_finished',
      session_id: PREPARING_ID,
    });

    expect(screen.queryByTestId('preparation-progress')).toBeNull();
    expect(screen.getByTestId('preparation-notice')).toHaveTextContent(
      'Preparing x7c1/delta',
    );
    expect(useLiveStore.getState().preparation).toEqual({});
  });

  /** Land the clone and have the launch stop to ask about the branch's agent settings. */
  async function awaitAgentSettings(api: MockApi): Promise<HTMLElement> {
    api.launchPreparedSession(PREPARING_ID);
    const confirmation = {
      branch: 'fix/obscure',
      commit: '4f1c2e9',
      agent_config_changes: [
        {
          path: '.mcp.json',
          diff: 'diff --git a/.mcp.json b/.mcp.json\n+{"mcpServers": {}}',
          diff_truncated: false,
        },
      ],
    };
    // The mock mirrors the event onto the row as the server does; the page
    // hears it (subscribed in `startPreparingSession`) and refetches the row
    // that carries the question.
    api.requireAgentSettings(PREPARING_ID, confirmation);
    return screen.findByTestId('agent-settings-confirmation');
  }

  it('shows the branch’s agent-settings diff once cloned, and Start confirms the commit shown', async () => {
    const { api } = await startPreparingSession();
    const confirmed: unknown[] = [];
    server.use(
      http.post('*/api/sessions/:id/agent-settings/confirm', async ({ request }) => {
        confirmed.push(await request.clone().json());
      }),
    );

    const question = await awaitAgentSettings(api);

    expect(question).toHaveTextContent('The branch fix/obscure changes agent configuration');
    expect(within(question).getByTestId('agent-config-diff')).toHaveTextContent(
      '{"mcpServers": {}}',
    );
    fireEvent.click(within(question).getByRole('button', { name: 'Start' }));

    await waitFor(() => expect(confirmed).toEqual([{ commit: '4f1c2e9' }]));
    // The row no longer waits once the list refetches.
    await waitFor(() =>
      expect(screen.queryByTestId('agent-settings-confirmation')).toBeNull(),
    );
  });

  it('Don’t start refuses the branch’s agent settings, and the session shows why it never started', async () => {
    const { api } = await startPreparingSession();

    const question = await awaitAgentSettings(api);
    fireEvent.click(
      within(question).getByRole('button', { name: "Don't start" }),
    );

    expect(await screen.findByTestId('failed-session-pane')).toBeInTheDocument();
    expect(screen.getByTestId('failed-session-reason')).toHaveTextContent(
      'the changes branch fix/obscure makes to the agent settings were refused',
    );
  });

  it('shows the failed pane with the server’s reason when the clone fails, and Retry starts from the repository again', async () => {
    const { api, sent } = await startPreparingSession();

    api.failPreparation(PREPARING_ID, 'Could not resolve host: github.com');

    expect(await screen.findByTestId('failed-session-pane')).toBeInTheDocument();
    expect(screen.getByTestId('failed-session-reason')).toHaveTextContent(
      'could not clone x7c1/delta: Could not resolve host: github.com',
    );
    expect(screen.queryByTestId('preparation-notice')).toBeNull();
    expect(useLiveStore.getState().preparation).toEqual({});

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({
      new_session: true,
      text: 'read the README',
      repository: { owner: 'x7c1', name: 'delta' },
    });
    expect(sent[1]).not.toHaveProperty('workdir');
  });

  it('Retry after a failed clone starts the new session with every send the failed one held, in order', async () => {
    const { api, sent } = await startPreparingSession();
    const textarea = screen.getByPlaceholderText(
      'Message sends when the session is ready…',
    );
    for (const text of ['and check the tests', 'then the docs']) {
      fireEvent.change(textarea, { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(sent.at(-1)?.text).toBe(text));
    }

    api.failPreparation(PREPARING_ID, 'Could not resolve host: github.com');
    await screen.findByTestId('failed-session-pane');
    await waitFor(() =>
      expect(screen.getAllByTestId('failed-session-prompt')).toHaveLength(3),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    const retried = mockSpawnSessionId(2);
    await waitFor(() => expect(sent).toHaveLength(6));
    expect(sent[3]).toEqual({
      new_session: true,
      text: 'read the README',
      repository: { owner: 'x7c1', name: 'delta' },
    });
    // The two sends queued behind the first go to the new session, in order.
    expect(sent.slice(4).map((body) => body.text)).toEqual([
      'and check the tests',
      'then the docs',
    ]);
    const threadOf = (body: SendRequest) =>
      'thread_id' in body ? body.thread_id : undefined;
    expect(threadOf(sent[4])).toBeDefined();
    expect(threadOf(sent[5])).toBe(threadOf(sent[4]));
    await waitFor(() =>
      expect(useNavStore.getState().focusedSessionId).toBe(retried),
    );
    // The failed session goes once everything is carried.
    await waitFor(() =>
      expect(screen.queryByTestId('failed-session-pane')).toBeNull(),
    );
  });

  it('is cancelled by Close, as a starting session is', async () => {
    await startPreparingSession();
    const card = preparingCard();

    fireEvent.click(
      within(card).getByRole('button', { name: /Session actions for/ }),
    );
    // A starting session offers Close, never Remove.
    expect(screen.queryByRole('menuitem', { name: 'Remove' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close' }));

    expect(
      await screen.findByText('This launch was cancelled.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('preparation-notice')).toBeNull();
  });
});
