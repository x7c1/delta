import { describe, expect, it } from 'vitest';
import type { HttpHandler } from 'msw';
import type {
  SendResponse,
  SendsResponse,
  SessionEvent,
  SessionsResponse,
} from '@delta/wire-gen';
import { createMockApi } from './handlers';
import { runGet, runPost, runWithMethod } from './handlerTestRequests';
import { MOCK_CLOSED_WHILE_STARTING_REASON } from './sessionHandlers';
import { MOCK_DELTA_HOME } from './storageFixtures';

/**
 * A new session started from `owner/repo`: the mock creates it `preparing`
 * when Delta has no clone of the repository, and a test drives the clone —
 * progress, then a launch or a failure — as `docs/guides/api/sends.md`
 * ("Starting in a repository") describes the server doing it.
 */

const SENDS_URL = 'http://localhost/api/sends';

async function startFromRepository(
  handlers: HttpHandler[],
  text = 'look at the repository',
): Promise<SendResponse> {
  const response = await runPost(handlers, '/api/sends', SENDS_URL, {
    new_session: true,
    text,
    repository: { owner: 'x7c1', name: 'delta' },
  });
  expect(response.status).toBe(201);
  return (await response.json()) as SendResponse;
}

async function listedSession(handlers: HttpHandler[], sessionId: string) {
  const page = (await (
    await runGet(handlers, '/api/sessions', 'http://localhost/api/sessions?limit=100')
  ).json()) as SessionsResponse;
  return page.sessions.find((item) => item.session.id === sessionId);
}

async function openSends(handlers: HttpHandler[], sessionId: string) {
  const envelope = (await (
    await runGet(
      handlers,
      '/api/sessions/:id/sends',
      `http://localhost/api/sessions/${sessionId}/sends`,
    )
  ).json()) as SendsResponse;
  return envelope.sends;
}

describe('a mock session started from a repository', () => {
  it('waits for the clone as a preparing session whose sends are queued', async () => {
    const api = createMockApi();
    const handlers = api.handlers as HttpHandler[];

    const { send } = await startFromRepository(handlers);
    await runPost(handlers, '/api/sends', SENDS_URL, {
      thread_id: send.thread_id,
      text: 'and this while it clones',
    });

    expect(send.status).toBe('queued');
    const item = await listedSession(handlers, send.session_id);
    expect(item?.session.status).toBe('preparing');
    expect(item?.session.repository_display_name).toBe('x7c1/delta');
    expect(item?.session.cwd).toBe(`${MOCK_DELTA_HOME}/repos/x7c1/delta`);
    expect(item?.open).toBe(false);
    expect(
      (await openSends(handlers, send.session_id)).map((s) => [s.text, s.status]),
    ).toEqual([
      ['look at the repository', 'queued'],
      ['and this while it clones', 'queued'],
    ]);
  });

  it('refuses a branch send while it prepares, as for any starting session', async () => {
    const handlers = createMockApi().handlers as HttpHandler[];
    const { send } = await startFromRepository(handlers);

    const refused = await runPost(handlers, '/api/sends', SENDS_URL, {
      thread_id: send.thread_id,
      semantic_parent_uuid: 'uuid-1',
      text: 'branch',
    });

    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'session_spawning' });
  });

  it('refuses a new session with both a workdir and a repository, or neither', async () => {
    const handlers = createMockApi().handlers as HttpHandler[];

    const both = await runPost(handlers, '/api/sends', SENDS_URL, {
      new_session: true,
      text: 'hi',
      workdir: '/home/dev/projects/delta',
      repository: { owner: 'x7c1', name: 'delta' },
    });
    const neither = await runPost(handlers, '/api/sends', SENDS_URL, {
      new_session: true,
      text: 'hi',
    });

    expect(both.status).toBe(400);
    expect(neither.status).toBe(400);
  });

  it('announces progress frames, leaving out an absent percentage', async () => {
    const api = createMockApi();
    const handlers = api.handlers as HttpHandler[];
    const { send } = await startFromRepository(handlers);
    const announced: SessionEvent[] = [];
    api.onServerEvent((event) => announced.push(event));

    api.reportPreparationProgress(send.session_id, 'Enumerating objects');
    api.reportPreparationProgress(send.session_id, 'Receiving objects', 45);

    expect(announced).toEqual([
      {
        kind: 'preparation_progress',
        session_id: send.session_id,
        repo_owner: 'x7c1',
        repo_name: 'delta',
        phase: 'Enumerating objects',
      },
      {
        kind: 'preparation_progress',
        session_id: send.session_id,
        repo_owner: 'x7c1',
        repo_name: 'delta',
        phase: 'Receiving objects',
        percent: 45,
      },
    ]);
    expect((await listedSession(handlers, send.session_id))?.session.status).toBe(
      'preparing',
    );
  });

  it('launches once the clone lands, and the next start from it launches at once', async () => {
    const api = createMockApi();
    const handlers = api.handlers as HttpHandler[];
    const { send } = await startFromRepository(handlers);
    const announced: SessionEvent[] = [];
    api.onServerEvent((event) => announced.push(event));

    api.launchPreparedSession(send.session_id);

    // The move out of `preparing` is announced, as on the server.
    expect(announced).toEqual([
      { kind: 'preparation_finished', session_id: send.session_id },
    ]);
    expect((await listedSession(handlers, send.session_id))?.session.status).toBe(
      'spawning',
    );
    api.applyEvent({ kind: 'session_registered', session_id: send.session_id });
    const bound = await listedSession(handlers, send.session_id);
    expect(bound?.session.status).toBe('active');
    expect(bound?.open).toBe(true);

    const second = await startFromRepository(handlers, 'a second session');
    expect(
      (await listedSession(handlers, second.send.session_id))?.session.status,
    ).toBe('spawning');
    expect(second.send.status).toBe('dispatched');
  });

  it('fails with the repository named when the clone fails, keeping its sends', async () => {
    const api = createMockApi();
    const handlers = api.handlers as HttpHandler[];
    const { send } = await startFromRepository(handlers);
    const announced: SessionEvent[] = [];
    api.onServerEvent((event) => announced.push(event));

    api.failPreparation(send.session_id, 'Could not resolve host: github.com');

    const reason = 'could not clone x7c1/delta: Could not resolve host: github.com';
    expect(announced).toEqual([
      {
        kind: 'spawn_failed',
        session_id: send.session_id,
        reason,
        cancelled: false,
      },
    ]);
    const item = await listedSession(handlers, send.session_id);
    expect(item?.session.status).toBe('failed');
    expect(item?.session.failure_reason).toBe(reason);
    expect((await openSends(handlers, send.session_id)).map((s) => s.text)).toEqual(
      ['look at the repository'],
    );
  });

  it('is cancelled by a close, as a starting session is', async () => {
    const api = createMockApi();
    const handlers = api.handlers as HttpHandler[];
    const { send } = await startFromRepository(handlers);
    const announced: SessionEvent[] = [];
    api.onServerEvent((event) => announced.push(event));

    const closed = await runPost(
      handlers,
      '/close',
      `http://localhost/api/sessions/${send.session_id}/close`,
    );

    expect(closed.status).toBe(204);
    expect(announced).toEqual([
      {
        kind: 'spawn_failed',
        session_id: send.session_id,
        reason: MOCK_CLOSED_WHILE_STARTING_REASON,
        cancelled: true,
      },
    ]);
    expect((await listedSession(handlers, send.session_id))?.session.status).toBe(
      'failed',
    );
  });

  it('is removed while it prepares, unlike a launch in flight', async () => {
    const api = createMockApi();
    const handlers = api.handlers as HttpHandler[];
    const { send } = await startFromRepository(handlers);

    const removed = await runWithMethod(
      handlers,
      'DELETE',
      '/api/sessions/:id',
      `http://localhost/api/sessions/${send.session_id}`,
    );

    expect(removed.status).toBe(200);
    expect(await listedSession(handlers, send.session_id)).toBeUndefined();
  });
});
