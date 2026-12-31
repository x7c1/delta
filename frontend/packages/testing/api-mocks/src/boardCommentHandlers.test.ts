import { describe, expect, it } from 'vitest';
import type { HttpHandler } from 'msw';
import type {
  BoardErrorBody,
  CommentThread,
  SessionCommentThread,
  SessionCommentThreadsResponse,
  SessionEvent,
} from '@delta/wire-gen';
import { createMockApi } from './handlers';
import { runGet, runPost } from './handlerTestRequests';
import { SESSION_ID } from './sessionFixtures';
import { mockArchitectureBoard } from './boardFixtures';

const PATH = 'docs/request-flow.board.json';
const BASE = `http://localhost/api/sessions/${SESSION_ID}/board/threads`;
const QUERY = `?path=${encodeURIComponent(PATH)}`;

/** A mock backend over the seeded board, with the events it announces. */
function setUp() {
  const api = createMockApi();
  const handlers = api.handlers as HttpHandler[];
  const events: SessionEvent[] = [];
  api.onServerEvent((event) => events.push(event));
  const list = async () => {
    const response = await runGet(handlers, '/board/threads', `${BASE}${QUERY}`);
    expect(response.status).toBe(200);
    return (await response.json()) as SessionCommentThreadsResponse;
  };
  return { api, handlers, events, list };
}

function changed(threadId: string): SessionEvent {
  return {
    kind: 'board_comments_changed',
    session_id: SESSION_ID,
    path: PATH,
    thread_id: threadId,
  };
}

describe('the comment-thread mock handlers', () => {
  it('start, read, reply to and list a thread as the person', async () => {
    const { handlers, events, list } = setUp();

    const started = await runPost(handlers, '/board/threads', `${BASE}${QUERY}`, {
      target: { kind: 'edge', id: 'e-1' },
      body: 'Which socket?',
    });
    expect(started.status).toBe(200);
    const thread = (await started.json()) as SessionCommentThread;
    expect(thread.agent_notice).toEqual({ status: 'sent' });
    expect(thread.target).toEqual({
      kind: 'edge',
      edge: {
        id: 'e-1',
        from: { id: 'browser', label: 'Browser' },
        to: { id: 'server', label: 'delta-server' },
        label: 'REST + /ws',
      },
    });
    expect(thread.comments.map((c) => [c.author, c.body])).toEqual([
      ['person', 'Which socket?'],
    ]);
    expect(thread.awaiting_reply).toBe(true);

    const replied = await runPost(
      handlers,
      '/threads/:threadId/comments',
      `${BASE}/${thread.id}/comments${QUERY}`,
      { body: 'The one at /ws.' },
    );
    expect(replied.status).toBe(200);
    expect(((await replied.json()) as SessionCommentThread).agent_notice).toEqual({
      status: 'sent',
    });

    const read = await runGet(handlers, '/threads/:threadId', `${BASE}/${thread.id}${QUERY}`);
    expect(read.status).toBe(200);
    expect(((await read.json()) as CommentThread).comments).toHaveLength(2);

    expect((await list()).threads).toEqual([
      expect.objectContaining({
        id: thread.id,
        comments: 2,
        last_author: 'person',
        awaiting_reply: true,
        unread: false,
      }),
    ]);
    expect(events).toEqual([changed(thread.id), changed(thread.id)]);
  });

  it("lists an agent's comment as unread until the thread is marked read", async () => {
    const { api, handlers, events, list } = setUp();
    api.setBoardComments(mockArchitectureBoard.id, [
      {
        id: 't-agent',
        target: { kind: 'node', id: 'store' },
        started_at: '2026-12-20T00:00:00Z',
        comments: [
          { author: 'agent', written_at: '2026-12-20T00:00:00Z', body: 'Is this WAL?' },
        ],
        personRead: 0,
      },
    ]);
    expect((await list()).threads[0]).toMatchObject({ id: 't-agent', unread: true });

    const marked = await runPost(
      handlers,
      '/threads/:threadId/read',
      `${BASE}/t-agent/read${QUERY}`,
    );
    expect(marked.status).toBe(204);
    expect((await list()).threads[0]).toMatchObject({ unread: false });
    expect(events).toEqual([changed('t-agent')]);
  });

  it('refuses what the server refuses', async () => {
    const { handlers, events } = setUp();
    const unknown = await runPost(handlers, '/board/threads', `${BASE}${QUERY}`, {
      target: { kind: 'node', id: 'nope' },
      body: 'x',
    });
    expect(unknown.status).toBe(422);
    expect((await unknown.json()) as BoardErrorBody).toMatchObject({
      code: 'comment_refused',
      kind: 'unknown_node',
    });

    const empty = await runPost(handlers, '/board/threads', `${BASE}${QUERY}`, {
      target: { kind: 'node', id: 'store' },
      body: '  ',
    });
    expect(((await empty.json()) as BoardErrorBody).kind).toBe('empty_body');

    const missing = await runPost(
      handlers,
      '/threads/:threadId/read',
      `${BASE}/t-missing/read${QUERY}`,
    );
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as BoardErrorBody).code).toBe('thread_not_found');
    expect(events).toEqual([]);
  });

  it('resolves and reopens a thread, refusing a reply while it is resolved', async () => {
    const { api, handlers, events, list } = setUp();
    api.setBoardComments(mockArchitectureBoard.id, [
      {
        id: 't-1',
        target: { kind: 'node', id: 'store' },
        started_at: '2026-12-20T00:00:00Z',
        comments: [{ author: 'person', written_at: '2026-12-20T00:00:00Z', body: 'WAL?' }],
        personRead: 1,
      },
    ]);
    expect((await list()).threads[0]).toMatchObject({ resolved: false, awaiting_reply: true });

    const resolved = await runPost(
      handlers,
      '/threads/:threadId/resolve',
      `${BASE}/t-1/resolve${QUERY}`,
    );
    expect(resolved.status).toBe(200);
    expect((await resolved.json()) as CommentThread).toMatchObject({
      resolved: true,
      awaiting_reply: false,
    });
    expect((await list()).threads[0]).toMatchObject({ resolved: true, awaiting_reply: false });

    const refused = await runPost(
      handlers,
      '/threads/:threadId/comments',
      `${BASE}/t-1/comments${QUERY}`,
      { body: 'More.' },
    );
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as BoardErrorBody).code).toBe('thread_resolved');

    const reopened = await runPost(
      handlers,
      '/threads/:threadId/reopen',
      `${BASE}/t-1/reopen${QUERY}`,
    );
    expect(((await reopened.json()) as CommentThread).resolved).toBe(false);
    expect((await list()).threads[0]).toMatchObject({ resolved: false, awaiting_reply: true });
    expect(events).toEqual([changed('t-1'), changed('t-1')]);
  });
});
