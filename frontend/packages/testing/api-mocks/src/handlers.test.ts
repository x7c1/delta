import { describe, expect, it } from 'vitest';
import type { HttpHandler } from 'msw';
import type {
  CloneRoot,
  GitBranchesResponse,
  GitRepoResponse,
  LaunchOption,
  SendResponse,
  SendsResponse,
  SessionEvent,
  SessionsResponse,
} from '@delta/wire-gen';
import { createHandlers, createMockApi } from './handlers';
import { runGet, runPost } from './handlerTestRequests';
import { MOCK_CLOSED_WHILE_STARTING_REASON } from './sessionHandlers';
import { mockSpawnSessionId } from './fixtures';
import {
  FILLER_SESSION_COUNT,
  SESSIONS_PAGE_SIZE,
  SESSION_ID,
  SESSION_ID_2,
  SESSION_ID_3,
  MAIN_THREAD_ID,
  SESSION_3_MAIN_THREAD_ID,
} from './sessionFixtures';
import { MOCK_GIT_REPO_ROOT } from './workdirFixtures';

/**
 * The `GET /api/sessions` mock is cursor-paginated so the infinite-scroll path
 * (a non-null `next_cursor`, then a terminal `null`) is exercised without a
 * backend. These tests drive the handler directly and walk the cursor chain to
 * verify every seeded session is reachable exactly once, in order, across pages,
 * under the server's open-first ordering.
 */

/**
 * Live sessions in the seed data: `sess-mock-1` alone is open, and nothing is
 * mid-spawn. The list is open-first and `limit` bounds only its *closed*
 * portion, so the first page holds this many entries plus the limit.
 */
const SEEDED_LIVE_SESSIONS = 1;

/** Resolve the `GET /api/sessions` handler for a given query string. */
async function getSessionsPage(
  handlers: HttpHandler[],
  query = '',
): Promise<SessionsResponse> {
  const handler = handlers.find(
    (h) => h.info.method === 'GET' && String(h.info.path).endsWith('/api/sessions'),
  );
  if (!handler) {
    throw new Error('GET /api/sessions handler not found');
  }
  const request = new Request(`http://localhost/api/sessions${query}`);
  const result = await handler.run({ request, requestId: 'test' });
  const response = result?.response;
  if (!response) {
    throw new Error('handler did not produce a response');
  }
  return (await response.json()) as SessionsResponse;
}

describe('GET /api/sessions mock pagination', () => {
  it('returns the first page with a non-null next_cursor when more remain', async () => {
    const handlers = createHandlers() as HttpHandler[];

    const first = await getSessionsPage(handlers);

    // Every live session plus a full closed page.
    expect(first.sessions).toHaveLength(SEEDED_LIVE_SESSIONS + SESSIONS_PAGE_SIZE);
    expect(first.next_cursor).not.toBeNull();
  });

  it('walks the cursor chain to a terminal null, covering every session once', async () => {
    const handlers = createHandlers() as HttpHandler[];

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string =
        cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
      const page: SessionsResponse = await getSessionsPage(handlers, query);
      expect(page.sessions.length).toBeGreaterThan(0);
      // The first page also carries the live group; later pages are closed-only.
      const cap =
        pages === 0 ? SEEDED_LIVE_SESSIONS + SESSIONS_PAGE_SIZE : SESSIONS_PAGE_SIZE;
      expect(page.sessions.length).toBeLessThanOrEqual(cap);
      for (const item of page.sessions) {
        seen.push(item.session.id);
      }
      cursor = page.next_cursor;
      pages += 1;
    } while (cursor !== null);

    // More than one page, terminating cleanly.
    expect(pages).toBeGreaterThan(1);
    // Every session appears exactly once across the walk (no dupes, no gaps).
    expect(new Set(seen).size).toBe(seen.length);
    // Open-first: sess-mock-1 is the only live session, so it leads even though
    // sess-mock-2 (closed) has the newer message; sess-mock-2 then heads the
    // closed group, ahead of the older filler sessions.
    expect(seen.slice(0, 2)).toEqual(['sess-mock-1', 'sess-mock-2']);
  });

  it('leads the first page with a live session older than every closed one', async () => {
    const api = createMockApi();
    const handlers = api.handlers as HttpHandler[];
    // The oldest filler session: no closed session sorts below it on recency,
    // so recency alone would put it on the very last page.
    const oldest = `sess-mock-fill-${FILLER_SESSION_COUNT}`;
    api.applyEvent({ kind: 'session_opened', session_id: oldest });
    // Close the one seeded open session so `oldest` is the only live one.
    api.applyEvent({ kind: 'session_closed', session_id: SESSION_ID });

    const page = await getSessionsPage(handlers);

    expect(page.sessions[0]?.session.id).toBe(oldest);
    expect(page.sessions).toHaveLength(SEEDED_LIVE_SESSIONS + SESSIONS_PAGE_SIZE);
    // The rest of the page is the closed group by recency, led by the two
    // detailed sessions.
    expect(page.sessions.slice(1).map((s) => s.session.id)).toEqual([
      SESSION_ID_2,
      SESSION_ID,
    ]);
  });

  it('lists a resumed session below every open one, whatever its creation time', async () => {
    const api = createMockApi();
    const handlers = api.handlers as HttpHandler[];
    // Created long before the seeded open session, so the creation time
    // alone would list it first.
    const oldest = `sess-mock-fill-${FILLER_SESSION_COUNT}`;
    api.applyEvent({ kind: 'session_opened', session_id: oldest });

    const page = await getSessionsPage(handlers);

    expect(page.sessions.slice(0, 2).map((s) => s.session.id)).toEqual([
      SESSION_ID,
      oldest,
    ]);
  });

  it('honors an explicit limit', async () => {
    const handlers = createHandlers() as HttpHandler[];

    const page = await getSessionsPage(handlers, '?limit=1');

    // `limit` caps the closed portion; the live group rides on top of it.
    expect(page.sessions).toHaveLength(SEEDED_LIVE_SESSIONS + 1);
    expect(page.next_cursor).not.toBeNull();
  });
});

describe('resume-unavailable session mock', () => {
  it('refuses to open the resume-unavailable session with 409 resume_unavailable', async () => {
    const handlers = createHandlers() as HttpHandler[];

    const response = await runPost(
      handlers,
      '/open',
      `http://localhost/api/sessions/${SESSION_ID_3}/open`,
    );

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('resume_unavailable');
  });

  it('refuses a send to the resume-unavailable session with 409 resume_unavailable', async () => {
    const handlers = createHandlers() as HttpHandler[];

    const response = await runPost(handlers, '/api/sends', 'http://localhost/api/sends', {
      thread_id: SESSION_3_MAIN_THREAD_ID,
      text: 'resume please',
    });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('resume_unavailable');
  });

  it('still opens a normal closed session (the gate is specific to resume-unavailable)', async () => {
    const handlers = createHandlers() as HttpHandler[];

    const response = await runPost(
      handlers,
      '/open',
      `http://localhost/api/sessions/${SESSION_ID_2}/open`,
    );

    expect(response.status).toBe(204);
  });
});

/** A session's open sends via the mock `GET /api/sessions/{id}/sends`. */
async function getOpenSends(
  handlers: HttpHandler[],
  sessionId: string,
): Promise<SendsResponse> {
  const response = await runGet(
    handlers,
    '/sends',
    `http://localhost/api/sessions/${sessionId}/sends`,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as SendsResponse;
}

describe('GET /api/sessions/{id}/sends mock', () => {
  it('lists only the session’s non-terminal sends, oldest first', async () => {
    const { handlers, applyEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    // Two sends into the open session; both list, in submit order.
    const first = (await (
      await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
        thread_id: MAIN_THREAD_ID,
        text: 'first',
      })
    ).json()) as SendResponse;
    await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
      thread_id: MAIN_THREAD_ID,
      text: 'second',
    });

    let sends = (await getOpenSends(httpHandlers, SESSION_ID)).sends;
    expect(sends.map((s) => s.text)).toEqual(['first', 'second']);
    expect(sends.every((s) => s.status === 'dispatched')).toBe(true);

    // turn_started resolves the named send only.
    applyEvent({
      kind: 'turn_started',
      session_id: SESSION_ID,
      send_id: first.send.id,
      thread_id: MAIN_THREAD_ID,
      matched_uuid: 'uuid-m1',
    });
    sends = (await getOpenSends(httpHandlers, SESSION_ID)).sends;
    expect(sends.map((s) => s.text)).toEqual(['second']);

    // turn_completed drains the rest of the session's open sends.
    applyEvent({
      kind: 'turn_completed',
      session_id: SESSION_ID,
      thread_id: MAIN_THREAD_ID,
      stop_reason: null,
    });
    sends = (await getOpenSends(httpHandlers, SESSION_ID)).sends;
    expect(sends).toEqual([]);
  });

  it('reports the turn as in_flight from turn_started until turn_completed', async () => {
    // The envelope must mirror the real server's turn phases across a full
    // turn: `awaiting_echo` while the dispatch is outstanding, `in_flight`
    // for the whole running turn (whose send is already `matched`, so the
    // send list alone would wrongly read as idle), and `idle` only after the
    // turn ends. The `in_flight` report is what the app's authoritative
    // turn re-seed reconciles against — an `idle` here mid-turn would wipe
    // the running flag the `turn_started` event just set.
    const { handlers, applyEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    const posted = (await (
      await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
        thread_id: MAIN_THREAD_ID,
        text: 'drive a turn',
      })
    ).json()) as SendResponse;

    let envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.turn.state).toBe('awaiting_echo');

    applyEvent({
      kind: 'turn_started',
      session_id: SESSION_ID,
      send_id: posted.send.id,
      thread_id: MAIN_THREAD_ID,
      matched_uuid: 'uuid-m1',
    });
    envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.turn).toEqual({
      state: 'in_flight',
      send_id: posted.send.id,
      thread_id: MAIN_THREAD_ID,
    });

    applyEvent({
      kind: 'turn_completed',
      session_id: SESSION_ID,
      thread_id: MAIN_THREAD_ID,
      stop_reason: null,
    });
    envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.turn).toEqual({
      state: 'idle',
      send_id: null,
      thread_id: null,
    });
  });

  it('stops an in-flight turn once, announcing turn_interrupted', async () => {
    // `POST /api/sessions/{id}/stop-turn` ends the in-flight turn the way
    // the real server does: the envelope reads idle again and the turn's end is
    // announced. A second stop finds nothing in flight and is refused with
    // the server's stable code.
    const { handlers, applyEvent, onServerEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];
    const announced: SessionEvent[] = [];
    onServerEvent((event) => announced.push(event));
    const stopUrl = `http://localhost/api/sessions/${SESSION_ID}/stop-turn`;

    const posted = (await (
      await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
        thread_id: MAIN_THREAD_ID,
        text: 'drive a turn',
      })
    ).json()) as SendResponse;
    applyEvent({
      kind: 'turn_started',
      session_id: SESSION_ID,
      send_id: posted.send.id,
      thread_id: MAIN_THREAD_ID,
      matched_uuid: 'uuid-m1',
    });

    const stopped = await runPost(httpHandlers, '/stop-turn', stopUrl);
    expect(stopped.status).toBe(204);
    expect(announced).toEqual([
      { kind: 'turn_interrupted', session_id: SESSION_ID, thread_id: MAIN_THREAD_ID },
    ]);
    const envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.turn.state).toBe('idle');

    const refused = await runPost(httpHandlers, '/stop-turn', stopUrl);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'turn_not_stoppable' });
  });

  it('drops the in-flight send when a mid-turn turn_started names none', async () => {
    // A background-task notification can start a prompt while the turn runs.
    // That prompt takes the turn over, so the real server's turn machine
    // stops naming the send that started it, and the mock follows.
    const { handlers, applyEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    const posted = (await (
      await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
        thread_id: MAIN_THREAD_ID,
        text: 'drive a turn',
      })
    ).json()) as SendResponse;

    applyEvent({
      kind: 'turn_started',
      session_id: SESSION_ID,
      send_id: posted.send.id,
      thread_id: MAIN_THREAD_ID,
      matched_uuid: 'uuid-m1',
    });
    applyEvent({
      kind: 'turn_started',
      session_id: SESSION_ID,
      send_id: null,
      thread_id: MAIN_THREAD_ID,
      matched_uuid: null,
    });
    const envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.turn).toEqual({
      state: 'in_flight',
      send_id: null,
      thread_id: MAIN_THREAD_ID,
    });
  });

  it('reports the pending-permission queue as head plus depth', async () => {
    // The mock mirrors the real server's queue: several approvals can be
    // outstanding at once (a parallel tool-call fan-out), the envelope reports
    // the OLDEST as the head with the total depth beside it, and a resolution
    // retires only the request it names — so the next one becomes the head.
    const { handlers, applyEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    for (const [requestId, command] of [
      [11, 'cat a'],
      [12, 'cat b'],
      [13, 'cat c'],
    ] as const) {
      applyEvent({
        kind: 'permission_requested',
        session_id: SESSION_ID,
        request_id: requestId,
        tool_name: command,
        tool_input: '{}',
      });
    }

    let envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.permission?.request_id).toBe(11);
    expect(envelope.permission_count).toBe(3);

    // A middle request resolves: the head is untouched, the depth shrinks.
    applyEvent({
      kind: 'permission_resolved',
      session_id: SESSION_ID,
      request_id: 12,
    });
    envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.permission?.request_id).toBe(11);
    expect(envelope.permission_count).toBe(2);

    // The head resolves: the next request takes over.
    applyEvent({
      kind: 'permission_resolved',
      session_id: SESSION_ID,
      request_id: 11,
    });
    envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.permission?.request_id).toBe(13);
    expect(envelope.permission_count).toBe(1);

    // The turn ending sweeps whatever is left, as the server's runtime does.
    applyEvent({
      kind: 'turn_completed',
      session_id: SESSION_ID,
      thread_id: MAIN_THREAD_ID,
      stop_reason: null,
    });
    envelope = await getOpenSends(httpHandlers, SESSION_ID);
    expect(envelope.permission).toBeNull();
    expect(envelope.permission_count).toBe(0);
  });

  it('responds 404 for an unknown session id', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runGet(
      handlers,
      '/sends',
      'http://localhost/api/sessions/ghost/sends',
    );
    expect(response.status).toBe(404);
  });
});

const SENDS_URL = 'http://localhost/api/sends';

describe('new-session send mock (eager rows)', () => {
  it('refuses a new-session send without a working directory', async () => {
    const httpHandlers = createMockApi().handlers as HttpHandler[];
    const response = await runPost(httpHandlers, '/api/sends', SENDS_URL, {
      new_session: true,
      text: 'kick off',
    });
    expect(response.status).toBe(400);
  });

  it('mints real session/thread/send ids and lists the spawning row', async () => {
    const { handlers } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    const body = (await (
      await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
        new_session: true,
        workdir: MOCK_GIT_REPO_ROOT,
        text: 'kick off',
      })
    ).json()) as SendResponse;

    const sessionId = mockSpawnSessionId(1);
    expect(body.send.session_id).toBe(sessionId);
    expect(body.send.thread_id).toBeGreaterThan(0);
    expect(body.send.id).toBeGreaterThan(0);
    expect(body.send.status).toBe('dispatched');

    // The session is listed from the moment the send was accepted, reading
    // `spawning` and not yet open — that is the row the workspace focuses.
    const page = await getSessionsPage(httpHandlers, '?limit=100');
    const listed = page.sessions.find((s) => s.session.id === sessionId);
    expect(listed?.session.status).toBe('spawning');
    expect(listed?.open).toBe(false);

    // Its open sends are queryable too, so the first prompt's chip renders
    // from "server" state across the spawn window.
    const sends = (await getOpenSends(httpHandlers, sessionId)).sends;
    expect(sends.map((s) => s.text)).toEqual(['kick off']);
  });

  it('queues a second plain send while the row is still spawning', async () => {
    // Pins the mock to the real server's acceptance: a plain send during the
    // spawn window is recorded `queued` (the server types it at the bind), so a
    // frontend that keeps Send enabled there exercises the same path the server
    // takes (see the guard in `sendHandlers.ts`).
    const { handlers, applyEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    const first = (await (
      await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
        new_session: true,
        workdir: MOCK_GIT_REPO_ROOT,
        text: 'kick off',
      })
    ).json()) as SendResponse;

    const queued = await runPost(
      httpHandlers,
      '/api/sends',
      'http://localhost/api/sends',
      { thread_id: first.send.thread_id, text: 'and one more' },
    );
    expect(queued.status).toBe(201);
    expect(((await queued.json()) as SendResponse).send.status).toBe('queued');

    // Once the launch registers, a send there dispatches immediately again.
    applyEvent({
      kind: 'session_registered',
      session_id: first.send.session_id,
    });
    const accepted = await runPost(
      httpHandlers,
      '/api/sends',
      'http://localhost/api/sends',
      { thread_id: first.send.thread_id, text: 'now you are up' },
    );
    expect(accepted.status).toBe(201);
    expect(((await accepted.json()) as SendResponse).send.status).toBe(
      'dispatched',
    );
  });

  it('refuses a branch send while the row is still spawning', async () => {
    // The one shape the server still refuses there: a session that has never
    // bound has ingested no message to branch from, so `409 session_spawning`
    // stands for branch sends alone.
    const { handlers } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    const first = (await (
      await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
        new_session: true,
        workdir: MOCK_GIT_REPO_ROOT,
        text: 'kick off',
      })
    ).json()) as SendResponse;

    const refused = await runPost(
      httpHandlers,
      '/api/sends',
      'http://localhost/api/sends',
      {
        thread_id: first.send.thread_id,
        text: 'branch from nothing',
        semantic_parent_uuid: 'no-such-message',
      },
    );
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code?: string }).code).toBe(
      'session_spawning',
    );
  });

  it('activates the row on session_registered and fails it on spawn_failed', async () => {
    const { handlers, applyEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
      new_session: true,
      workdir: MOCK_GIT_REPO_ROOT,
      text: 'will register',
    });
    await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
      new_session: true,
      workdir: MOCK_GIT_REPO_ROOT,
      text: 'will fail',
    });
    const registered = mockSpawnSessionId(1);
    const failed = mockSpawnSessionId(2);

    // Both rows are listed from acceptance; registration only flips one of
    // them to `active` + open.
    let page = await getSessionsPage(httpHandlers, '?limit=100');
    expect(
      page.sessions
        .filter((s) => [registered, failed].includes(s.session.id))
        .map((s) => s.session.status),
    ).toEqual(['spawning', 'spawning']);

    applyEvent({ kind: 'session_registered', session_id: registered });
    page = await getSessionsPage(httpHandlers, '?limit=100');
    const listed = page.sessions.find((s) => s.session.id === registered);
    expect(listed?.open).toBe(true);
    expect(listed?.session.status).toBe('active');

    // The reaped spawn stays listed, now `failed` and carrying the reason —
    // exactly as the real server leaves it — and its undelivered send is still
    // readable, which is what the failed session's own screen shows.
    applyEvent({
      kind: 'spawn_failed',
      cancelled: false,
      session_id: failed,
      pane_token: 'pane-x',
      reason: 'git error: worktree add failed',
    });
    page = await getSessionsPage(httpHandlers, '?limit=100');
    const reaped = page.sessions.find((s) => s.session.id === failed);
    expect(reaped?.session.status).toBe('failed');
    expect(reaped?.open).toBe(false);
    expect(reaped?.session.failure_reason).toBe(
      'git error: worktree add failed',
    );
    const { sends } = await getOpenSends(httpHandlers, failed);
    expect(sends.map((send) => send.text)).toEqual(['will fail']);
  });

  it('cancels the launch when a still-spawning row is closed, reporting spawn_failed', async () => {
    // Mirrors the server: a close on a session that never bound is not a
    // tear-down-but-keep — it cancels the launch, marks the row `failed` with
    // the reason on it, and reports the cancellation on the live channel.
    // Without the emitted event a mock-mode client would never learn the
    // outcome of the request it made.
    const { handlers, onServerEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    const first = (await (
      await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
        new_session: true,
        workdir: MOCK_GIT_REPO_ROOT,
        text: 'kick off',
      })
    ).json()) as SendResponse;
    await runPost(httpHandlers, '/api/sends', 'http://localhost/api/sends', {
      thread_id: first.send.thread_id,
      text: 'and one more while it starts',
    });
    const sessionId = first.send.session_id;

    const reported: SessionEvent[] = [];
    onServerEvent((event) => reported.push(event));

    const closed = await runPost(
      httpHandlers,
      '/close',
      `http://localhost/api/sessions/${sessionId}/close`,
    );

    expect(closed.status).toBe(204);
    expect(reported).toEqual([
      {
        kind: 'spawn_failed',
        // The user asked for it, so the mock marks it as the real server does
        // and a mock-mode client words it as a cancel.
        cancelled: true,
        session_id: sessionId,
        reason: MOCK_CLOSED_WHILE_STARTING_REASON,
      },
    ]);
    // The row stays in the list, marked `failed` with the reason on it, as it
    // does after any spawn_failed.
    const page = await getSessionsPage(httpHandlers, '?limit=100');
    const row = page.sessions.find((s) => s.session.id === sessionId);
    expect(row?.session.status).toBe('failed');
    expect(row?.session.failure_reason).toBe(MOCK_CLOSED_WHILE_STARTING_REASON);
    // And the messages it never delivered are still open against it, which is
    // what the failed session's own screen reads.
    const { sends } = await getOpenSends(httpHandlers, sessionId);
    expect(sends.map((send) => send.text)).toEqual([
      'kick off',
      'and one more while it starts',
    ]);
  });

  it('still only flips `open` when a bound session is closed', async () => {
    // The other half of the branch: a session that HAS bound keeps its data, so
    // its close must neither delete the row nor report a cancellation.
    const { handlers, onServerEvent } = createMockApi();
    const httpHandlers = handlers as HttpHandler[];

    const reported: SessionEvent[] = [];
    onServerEvent((event) => reported.push(event));

    const closed = await runPost(
      httpHandlers,
      '/close',
      `http://localhost/api/sessions/${SESSION_ID}/close`,
    );

    expect(closed.status).toBe(204);
    expect(reported).toEqual([]);
    const page = await getSessionsPage(httpHandlers, '?limit=100');
    const listed = page.sessions.find((s) => s.session.id === SESSION_ID);
    expect(listed?.open).toBe(false);
    expect(listed?.session.status).toBe('active');
  });
});

describe('git workdir mocks', () => {
  it('reports the repo root and default branch for a path in the mock repo', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runGet(
      handlers,
      '/api/workdir/git',
      `http://localhost/api/workdir/git?path=${encodeURIComponent(MOCK_GIT_REPO_ROOT)}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as GitRepoResponse;
    expect(body.repo_root).toBe(MOCK_GIT_REPO_ROOT);
    expect(body.default_branch).toBe('main');
  });

  it('reports a null repo root for a non-git path (never errors)', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runGet(
      handlers,
      '/api/workdir/git',
      'http://localhost/api/workdir/git?path=%2Fhome%2Fdev%2Fscratch',
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as GitRepoResponse;
    expect(body.repo_root).toBeNull();
    expect(body.default_branch).toBeNull();
  });

  it('lists remote branches for a repo path', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runGet(
      handlers,
      '/api/workdir/git/branches',
      `http://localhost/api/workdir/git/branches?path=${encodeURIComponent(MOCK_GIT_REPO_ROOT)}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as GitBranchesResponse;
    expect(body.default_branch).toBe('main');
    expect(body.remote_branches).toEqual(['main', 'develop', 'release/1.0']);
  });

  it('rejects the branches endpoint for a non-git path with 400', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runGet(
      handlers,
      '/api/workdir/git/branches',
      'http://localhost/api/workdir/git/branches?path=%2Fhome%2Fdev%2Fscratch',
    );
    expect(response.status).toBe(400);
  });

  // `path` is required on both git endpoints, and the server decides that on a
  // trimmed value (`WorkdirGitQuery::require_path`). These pin the mock to the
  // same rule: a mock that answers 200 where the real server answers 400 lets a
  // frontend bug pass every mock-backed test and fail only against the backend.
  it.each([
    ['omitted', ''],
    ['empty', '?path='],
    ['whitespace-only', '?path=%20%20'],
  ])('rejects the repo probe for a %s path with 400', async (_label, query) => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runGet(
      handlers,
      '/api/workdir/git',
      `http://localhost/api/workdir/git${query}`,
    );
    expect(response.status).toBe(400);
  });

  it.each([
    ['omitted', ''],
    ['empty', '?path='],
    ['whitespace-only', '?path=%20%20'],
  ])(
    'rejects the branches endpoint for a %s path with 400',
    async (_label, query) => {
      const handlers = createHandlers() as HttpHandler[];
      const response = await runGet(
        handlers,
        '/api/workdir/git/branches',
        `http://localhost/api/workdir/git/branches${query}`,
      );
      expect(response.status).toBe(400);
    },
  );

  it('trims a padded path before resolving it, as the server does', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const padded = encodeURIComponent(`  ${MOCK_GIT_REPO_ROOT}  `);
    const response = await runGet(
      handlers,
      '/api/workdir/git',
      `http://localhost/api/workdir/git?path=${padded}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as GitRepoResponse;
    expect(body.repo_root).toBe(MOCK_GIT_REPO_ROOT);
  });
});

/**
 * The clone-root mock canonicalises a submitted `path` exactly as the server's
 * `create_clone_root` does — trailing slashes stripped, the bare root left
 * alone, the result rejected when it comes out blank. These assert the same
 * input classes the server-side tests in `delta-server`'s `app.rs` name.
 */
describe('clone-root mock canonicalisation', () => {
  it.each([
    ['empty', ''],
    ['whitespace-only', '   '],
    ['double-slash', '//'],
    ['all-slashes', '///'],
  ])('rejects a %s path with 400', async (_label, path) => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runPost(
      handlers,
      '/api/clone-roots',
      'http://localhost/api/clone-roots',
      { path },
    );
    expect(response.status).toBe(400);
  });

  it('registers the bare filesystem root, which is not blank', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runPost(
      handlers,
      '/api/clone-roots',
      'http://localhost/api/clone-roots',
      { path: '/' },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as CloneRoot;
    expect(body.path).toBe('/');
  });

  it('strips a trailing slash so both spellings are the same row', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const created = await runPost(
      handlers,
      '/api/clone-roots',
      'http://localhost/api/clone-roots',
      { path: '/home/dev/projects/' },
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as CloneRoot;
    expect(body.path).toBe('/home/dev/projects');

    // The unslashed spelling now collides with it, which is what "the same row"
    // means on a server whose clone-root table keys on the path.
    const duplicate = await runPost(
      handlers,
      '/api/clone-roots',
      'http://localhost/api/clone-roots',
      { path: '/home/dev/projects' },
    );
    expect(duplicate.status).toBe(409);
    const duplicateBody = (await duplicate.json()) as { code?: string };
    expect(duplicateBody.code).toBe('clone_root_duplicate');
  });

  it('rejects a relative path with 400', async () => {
    const handlers = createHandlers() as HttpHandler[];
    const response = await runPost(
      handlers,
      '/api/clone-roots',
      'http://localhost/api/clone-roots',
      { path: 'home/dev/projects' },
    );
    expect(response.status).toBe(400);
  });
});

/**
 * The launch-option mock derives `choice_group` the way the real server does,
 * so a repeatable Claude flag registered twice stays two independent
 * checkboxes rather than collapsing into a radio group.
 */
describe('launch-option mock choice groups', () => {
  it('leaves two --allowedTools rows outside any choice group', async () => {
    const handlers = createHandlers() as HttpHandler[];

    const created: LaunchOption[] = [];
    for (const value of ['Read', 'Bash(git:*)']) {
      const response = await runPost(
        handlers,
        '/api/launch-options',
        'http://localhost/api/launch-options',
        { provider: 'claude', name: '--allowedTools', value },
      );
      expect(response.status).toBe(201);
      created.push((await response.json()) as LaunchOption);
    }

    expect(created.map((o) => o.choice_group)).toEqual([null, null]);
  });
});
