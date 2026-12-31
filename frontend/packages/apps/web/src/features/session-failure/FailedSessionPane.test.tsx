import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { ApiClient, queryKeys } from '@delta/api-client';
import type { Send, Session, SessionListItem } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { useLiveStore, type SpawnItem } from '../../store/liveStore';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import { useNotificationStore } from '../../store/notificationStore';
import { useLaunchTrustStore } from '../launch-trust/launchTrustStore';
import { FailedSessionPane } from './FailedSessionPane';

const FAILED_ID = 'sess-failed';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function failedSession(overrides: Partial<Session> = {}): SessionListItem {
  return {
    session: {
      id: FAILED_ID,
      cwd: '/work/delta',
      transcript_path: '',
      title: null,
      status: 'failed',
      created_at: '2026-01-01T00:00:00Z',
      opened_at: '2026-01-01T00:00:00.000Z',
      branch_at_launch: 'main',
      repo_root: '/work/delta',
      repository_display_name: 'x7c1/delta',
      provider: 'claude',
      provider_session_id: null,
      provider_thread_id: null,
      pull_request_number: null,
      failure_reason: 'git error: worktree add failed',
      closed_reason: null,
      ...overrides,
    },
    open: false,
    pane_starting: false,
    hooks_unreachable: false,
    agent_settings_confirmation: null,
    turn: { state: 'idle', send_id: null, thread_id: null },
    running_subagents: [],
    main_thread_id: 7,
    threads: [
      {
        id: 7,
        session_id: FAILED_ID,
        title: 'main',
        parent_thread_id: null,
        root_message_uuid: null,
        locator_quote: null,
        created_at: '2026-01-01T00:00:00Z',
        last_activity_at: null,
      },
    ],
    last_activity_at: null,
  };
}

function undelivered(text: string, id = 1): Send {
  return {
    id,
    session_id: FAILED_ID,
    thread_id: 7,
    semantic_parent_uuid: null,
    text,
    locator_quote: null,
    status: 'dispatched',
    matched_uuid: null,
    created_at: '2026-01-01T00:00:00Z',
    held_at: null,
  };
}

function trackedFailure(overrides: Partial<SpawnItem> = {}): SpawnItem {
  return {
    sessionId: FAILED_ID,
    threadId: 7,
    text: 'start a new session',
    firstSendId: 1,
    workdir: '/work/delta',
    launchOptionIds: [2, 5],
    provider: 'claude',
    worktree: null,
    pullRequestNumber: null,
    status: 'failed',
    ...overrides,
  };
}

function renderPane(item = failedSession(), sends: Send[] = []) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(queryKeys.sessionSends(item.session.id), { sends });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <FailedSessionPane item={item} />
      </ApiProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  useLiveStore.setState({ spawns: [], sending: [], localSends: {} });
  useNavStore.setState({ focusedSessionId: FAILED_ID });
  useNotificationStore.setState({ notifications: [] });
  server.use(
    http.get('*/api/sessions/:id/sends', () => HttpResponse.json({ sends: [] })),
  );
});

describe('FailedSessionPane', () => {
  it('explains the failure and shows what was never delivered', () => {
    useLiveStore.setState({ spawns: [trackedFailure()] });
    renderPane(failedSession(), [
      undelivered('start a new session', 1),
      undelivered('and one more while it started', 2),
    ]);

    expect(screen.getByText('This session never started.')).toBeInTheDocument();
    // The reason comes off the ROW, so it is there after a reload too.
    expect(screen.getByTestId('failed-session-reason')).toHaveTextContent(
      'git error: worktree add failed',
    );
    expect(
      screen.getAllByTestId('failed-session-prompt').map((el) => el.textContent),
    ).toEqual(['start a new session', 'and one more while it started']);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('renders a reason that quotes the pane as the terminal screen it is', () => {
    // A reason the watchdog wrote is multi-line: a headline, a blank line, and
    // then the pane's last lines verbatim. Without `whitespace-pre-wrap` the
    // browser folds every newline into a space and the captured screen — the
    // one thing that says what stopped the launch — arrives as a single run-on
    // line of scattered box-drawing characters. And without `font-mono` the
    // box it draws is measured in the proportional UI face, where every row's
    // closing `│` lands at a different x and the box falls apart. Asserted on
    // the classes because jsdom applies no CSS: `textContent` holds the
    // newlines either way, and knows nothing of fonts.
    renderPane(
      failedSession({
        failure_reason:
          'The launch did not start within 30 seconds, so Delta gave it up.' +
          '\n\nIts terminal was showing:\n╭─ Do you trust the files in this folder?' +
          '\n│ 1. Yes, proceed',
      }),
    );

    expect(screen.getByTestId('failed-session-reason')).toHaveClass(
      'whitespace-pre-wrap',
      'font-mono',
    );
  });

  it('says so plainly when Delta never heard why', () => {
    // The watchdog-shaped endings observe only silence. Leaving the question
    // hanging would read as a pane that failed to load its own explanation.
    renderPane(failedSession({ failure_reason: null }));

    expect(screen.getByTestId('failed-session-reason')).toHaveTextContent(
      /did not hear why/i,
    );
  });

  it('words a cancel as a cancel, not as a breakage', () => {
    // The user closed a session that was still starting. Nothing broke, so the
    // pane states what happened instead of alarming — and the persisted reason
    // names the close.
    useLiveStore.setState({ spawns: [trackedFailure({ cancelled: true })] });
    renderPane(failedSession({ failure_reason: 'closed while starting' }));

    expect(screen.getByText('This launch was cancelled.')).toBeInTheDocument();
    expect(screen.getByText('cancelled')).toBeInTheDocument();
    expect(screen.queryByText('failed')).toBeNull();
    expect(screen.getByTestId('failed-session-reason')).toHaveTextContent(
      'closed while starting',
    );
  });

  it('offers Remove alone when this browser does not hold the launch', () => {
    // Retry re-attempts the IDENTICAL launch, and the launch-option ids and
    // worktree request live only in this browser's spawn registry — a reload,
    // or another tab, has neither. Offering a button that would quietly launch
    // something else configured differently is worse than not offering it.
    renderPane();

    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('says that Retry sends every message again, when there are more', () => {
    // Retry carries everything typed behind the first prompt over to the
    // session it starts, so the screen says so rather than warning of a loss.
    useLiveStore.setState({ spawns: [trackedFailure()] });
    renderPane(failedSession(), [
      undelivered('start a new session', 1),
      undelivered('and one more while it started', 2),
    ]);

    expect(
      screen.getByTestId('failed-session-undelivered-fate'),
    ).toHaveTextContent(
      'Retry sends them all again, in this order, to the session it starts.',
    );
  });

  it('says what Remove destroys when Retry is not on offer', () => {
    // Without the tracked launch there is no Retry, so the single undelivered
    // message has no path out either: Remove is the only action and it takes
    // the text with it. "Remove" names the session, not the text, so the loss
    // has to be said.
    renderPane(failedSession(), [undelivered('never made it out', 1)]);

    expect(
      screen.getByTestId('failed-session-undelivered-fate'),
    ).toHaveTextContent('Remove deletes this session, and this text with it');
  });

  it('says nothing more when Retry re-sends all there is', () => {
    // One undelivered message is the launch's own prompt: Retry re-sends
    // exactly it, so there is nothing to warn about.
    useLiveStore.setState({ spawns: [trackedFailure()] });
    renderPane(failedSession(), [undelivered('start a new session', 1)]);
    expect(screen.queryByTestId('failed-session-undelivered-fate')).toBeNull();
  });

  it('Remove deletes the session and drops its tracked launch', async () => {
    const deleted: string[] = [];
    server.use(
      http.delete('*/api/sessions/:id', ({ params }) => {
        deleted.push(String(params.id));
        return HttpResponse.json({ removed: [], kept: [] });
      }),
    );
    useLiveStore.setState({ spawns: [trackedFailure()] });
    renderPane();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(deleted).toEqual([FAILED_ID]));
    await waitFor(() => expect(useLiveStore.getState().spawns).toEqual([]));
  });

  it('Retry re-launches the identical configuration and removes this row', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post('*/api/sends', async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({
          send: {
            ...undelivered('start a new session', 9),
            session_id: 'sess-retried',
            thread_id: 11,
            status: 'queued',
          },
        });
      }),
      http.delete('*/api/sessions/:id', () => HttpResponse.json({ removed: [], kept: [] })),
    );
    useLiveStore.setState({ spawns: [trackedFailure()] });
    renderPane();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    // The same first prompt, the same directory, the same launch options.
    expect(bodies[0]).toMatchObject({
      new_session: true,
      text: 'start a new session',
      workdir: '/work/delta',
      launch_option_ids: [2, 5],
    });
    // Focus moves to the new-session screen first, which is where the
    // workspace hands a fresh spawn's focus over from — so the retry lands the
    // user in the session it starts rather than on the row it replaces.
    expect(useNavStore.getState().focusedSessionId).toBe(NEW_SESSION_FOCUS);
    // And the failed row does not linger beside the session that replaced it.
    await waitFor(() =>
      expect(
        useLiveStore
          .getState()
          .spawns.some((spawn) => spawn.sessionId === FAILED_ID),
      ).toBe(false),
    );
  });

  /**
   * Serve a retry: the new-session POST starts `sess-retried` (main thread 11),
   * and every later POST is a plain send to it, recorded in `bodies` in the
   * order they arrive. `refuse` names a text the server refuses.
   */
  function serveRetry(refuse?: string) {
    const bodies: Record<string, unknown>[] = [];
    const deleted: string[] = [];
    let nextId = 20;
    server.use(
      http.post('*/api/sends', async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        if (body.text === refuse) {
          return HttpResponse.json({ error: 'the database is locked' }, { status: 500 });
        }
        return HttpResponse.json({
          send: {
            ...undelivered(String(body.text), nextId++),
            session_id: 'sess-retried',
            thread_id: 11,
            status: 'queued',
          },
        });
      }),
      http.delete('*/api/sessions/:id', ({ params }) => {
        deleted.push(String(params.id));
        return HttpResponse.json({ removed: [], kept: [] });
      }),
    );
    return { bodies, deleted };
  }

  it('Retry carries every send queued on the failed session over to the new one, in order', async () => {
    const { bodies, deleted } = serveRetry();
    useLiveStore.setState({ spawns: [trackedFailure()] });
    renderPane(failedSession(), [
      undelivered('start a new session', 1),
      undelivered('second', 2),
      undelivered('third', 3),
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(deleted).toEqual([FAILED_ID]));
    // The launch with the first prompt, then each later send, in order, to
    // the new session's main thread — and the row goes only after them all.
    expect(bodies).toEqual([
      expect.objectContaining({ new_session: true, text: 'start a new session' }),
      { thread_id: 11, text: 'second' },
      { thread_id: 11, text: 'third' },
    ]);
  });

  it('keeps the failed session when a send cannot be carried over', async () => {
    const { bodies, deleted } = serveRetry('second');
    useLiveStore.setState({ spawns: [trackedFailure()] });
    renderPane(failedSession(), [
      undelivered('start a new session', 1),
      undelivered('second', 2),
      undelivered('third', 3),
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(bodies).toHaveLength(2));
    await waitFor(() =>
      expect(
        useLiveStore.getState().sending.some((item) => item.status === 'failed'),
      ).toBe(true),
    );
    // Nothing after the refused send goes, and the row that still holds every
    // message stays.
    expect(bodies.map((body) => body.text)).toEqual(['start a new session', 'second']);
    expect(deleted).toEqual([]);
    // Retry is withdrawn: pressed again it would start yet another session and
    // send what the new one already holds.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    // The user is told what the new session holds and what stays here.
    const notice = useNotificationStore
      .getState()
      .notifications.find((n) => n.title === 'Could not carry every message over');
    expect(notice?.detail).toContain('the new session has only the first message');
    expect(notice?.detail).toContain('the failed session is kept with all of its messages');
  });

  it('says why Retry is held back when the undelivered sends cannot be loaded, and loads them again', async () => {
    let fail = true;
    server.use(
      http.get('*/api/sessions/:id/sends', () =>
        fail
          ? HttpResponse.json({ error: 'the database is locked' }, { status: 500 })
          : HttpResponse.json({ sends: [undelivered('start a new session', 1)] }),
      ),
    );
    useLiveStore.setState({ spawns: [trackedFailure()] });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={new ApiClient({ baseUrl: 'http://localhost' })}>
          <FailedSessionPane item={failedSession()} />
        </ApiProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId('failed-session-sends-error')).toHaveTextContent(
      'Retry waits until they load',
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Load again' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled(),
    );
    expect(screen.queryByTestId('failed-session-sends-error')).toBeNull();
  });

  it('holds Retry back until the undelivered sends have loaded', async () => {
    // Retry carries the sends from that list over and then removes the row; on
    // an empty list it would remove them uncarried.
    let answer: (() => void) | undefined;
    server.use(
      http.get(
        '*/api/sessions/:id/sends',
        () =>
          new Promise<Response>((resolve) => {
            answer = () =>
              resolve(
                HttpResponse.json({
                  sends: [
                    undelivered('start a new session', 1),
                    undelivered('second', 2),
                  ],
                }),
              );
          }),
      ),
    );
    useLiveStore.setState({ spawns: [trackedFailure()] });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={new ApiClient({ baseUrl: 'http://localhost' })}>
          <FailedSessionPane item={failedSession()} />
        </ApiProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
    await waitFor(() => expect(answer).toBeDefined());
    answer?.();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled(),
    );
  });

  it('Retry cancelled at the launch-trust confirmation keeps this row in focus', async () => {
    // A worktree retry asks again about what the branch holds now. Cancelling
    // starts nothing, so the failed row must stay — and the user stays on it
    // rather than being left on an empty new-session screen.
    const sent: unknown[] = [];
    const deleted: string[] = [];
    server.use(
      http.post('*/api/launch-trust', () =>
        HttpResponse.json({
          needs_confirmation: true,
          repository_untrusted: true,
          commit: 'abc123',
          agent_config_changes: [],
        }),
      ),
      http.post('*/api/sends', async ({ request }) => {
        sent.push(await request.json());
        return new HttpResponse(null, { status: 500 });
      }),
      http.delete('*/api/sessions/:id', ({ params }) => {
        deleted.push(String(params.id));
        return HttpResponse.json({ removed: [], kept: [] });
      }),
    );
    useLaunchTrustStore.setState({ pending: null });
    useLiveStore.setState({
      spawns: [
        trackedFailure({
          worktree: { start_point: { kind: 'remote_branch', name: 'feature' } },
        }),
      ],
    });
    renderPane();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(useLaunchTrustStore.getState().pending).not.toBeNull(),
    );
    useLaunchTrustStore.getState().answer(false);

    await waitFor(() =>
      expect(useNavStore.getState().focusedSessionId).toBe(FAILED_ID),
    );
    expect(sent).toEqual([]);
    expect(deleted).toEqual([]);
    expect(
      useLiveStore
        .getState()
        .spawns.some((spawn) => spawn.sessionId === FAILED_ID),
    ).toBe(true);
  });
});
