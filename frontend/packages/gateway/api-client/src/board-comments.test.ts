import { describe, expect, it, vi } from 'vitest';
import { MutationObserver, QueryClient } from '@tanstack/react-query';
import type {
  CommentThread,
  SessionCommentThread,
  SessionCommentThreadsResponse,
} from '@delta/wire-gen';
import { ApiClient } from './http';
import {
  markSessionCommentThreadReadOptions,
  replyToSessionCommentThreadOptions,
  resolveSessionCommentThreadOptions,
  startSessionCommentThreadOptions,
} from './board-queries';
import { queryKeys } from './query-keys';

const THREAD: CommentThread = {
  id: 't-1',
  target: { kind: 'node', node: { id: 'api', label: 'API' } },
  started_at: '2026-12-20T00:00:00Z',
  awaiting_reply: true,
  resolved: false,
  comments: [{ author: 'person', written_at: '2026-12-20T00:00:00Z', body: 'Why?' }],
};

const ANSWER: SessionCommentThread = { ...THREAD, agent_notice: { status: 'sent' } };

const LISTING: SessionCommentThreadsResponse = {
  threads: [
    {
      id: 't-1',
      target: THREAD.target,
      comments: 1,
      last_author: 'agent',
      last_written_at: '2026-12-20T00:00:00Z',
      awaiting_reply: false,
      resolved: false,
      unread: true,
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function clientAnswering(response: Response) {
  const fetchFn = vi.fn().mockResolvedValue(response);
  return { fetchFn, client: new ApiClient({ baseUrl: 'http://localhost', fetchFn }) };
}

const BASE = 'http://localhost/api/sessions/sess%201/board/threads';
const QUERY = '?path=docs%2Fa%20b.board.json';

describe('ApiClient board comments', () => {
  it('lists the threads of a session’s board', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse(LISTING));

    const result = await client.getSessionCommentThreads('sess 1', 'docs/a b.board.json');

    expect(result).toEqual(LISTING);
    expect(fetchFn).toHaveBeenCalledWith(`${BASE}${QUERY}`, {
      cache: 'no-store',
    });
  });

  it('starts a thread with the target and the body', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse(ANSWER));

    const result = await client.startSessionCommentThread('sess 1', 'docs/a b.board.json', {
      target: { kind: 'node', id: 'api' },
      body: 'Why?',
    });

    expect(result).toEqual(ANSWER);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${QUERY}`);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({
      target: { kind: 'node', id: 'api' },
      body: 'Why?',
    });
  });

  it('reads one thread and replies to it', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse(THREAD));
    await client.getSessionCommentThread('sess 1', 'docs/a b.board.json', 't-1');
    expect(fetchFn.mock.calls[0][0]).toBe(`${BASE}/t-1${QUERY}`);

    fetchFn.mockResolvedValue(jsonResponse(ANSWER));
    await client.replyToSessionCommentThread('sess 1', 'docs/a b.board.json', 't-1', {
      body: 'Because.',
    });
    const [url, init] = fetchFn.mock.calls[1] as [string, RequestInit];
    expect(url).toBe(`${BASE}/t-1/comments${QUERY}`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ body: 'Because.' });
  });

  it('marks a thread read', async () => {
    const { client, fetchFn } = clientAnswering(new Response(null, { status: 204 }));

    await client.markSessionCommentThreadRead('sess 1', 'docs/a b.board.json', 't-1');

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/t-1/read${QUERY}`);
    expect(init.method).toBe('POST');
  });

  it('resolves a thread and reopens it', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse({ ...THREAD, resolved: true }));

    const resolved = await client.resolveSessionCommentThread(
      'sess 1',
      'docs/a b.board.json',
      't-1',
    );
    expect(resolved.resolved).toBe(true);
    fetchFn.mockResolvedValue(jsonResponse(THREAD));
    await client.reopenSessionCommentThread('sess 1', 'docs/a b.board.json', 't-1');

    const urls = fetchFn.mock.calls.map(([url, init]) => [url, (init as RequestInit).method]);
    expect(urls).toEqual([
      [`${BASE}/t-1/resolve${QUERY}`, 'POST'],
      [`${BASE}/t-1/reopen${QUERY}`, 'POST'],
    ]);
  });
});

describe('writing a session’s board comments', () => {
  const PATH = 'a.board.json';
  const threadsKey = queryKeys.sessionBoardThreads('sess-1', PATH);
  const threadKey = queryKeys.sessionBoardThread('sess-1', PATH, 't-1');

  function seeded() {
    const queryClient = new QueryClient();
    queryClient.setQueryData(threadsKey, LISTING);
    return queryClient;
  }

  const isInvalidated = (queryClient: QueryClient, key: readonly unknown[]) =>
    queryClient.getQueryState(key)?.isInvalidated;

  it('holds a started thread and marks the thread list stale', async () => {
    const { client } = clientAnswering(jsonResponse(ANSWER));
    const queryClient = seeded();
    const mutation = new MutationObserver(
      queryClient,
      startSessionCommentThreadOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: PATH, target: { kind: 'node', id: 'api' }, body: 'Why?' });

    expect(queryClient.getQueryData(threadKey)).toEqual(THREAD);
    expect(isInvalidated(queryClient, threadsKey)).toBe(true);
  });

  it('holds the replied thread and marks the thread list stale', async () => {
    const { client } = clientAnswering(jsonResponse(ANSWER));
    const queryClient = seeded();
    const mutation = new MutationObserver(
      queryClient,
      replyToSessionCommentThreadOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: PATH, threadId: 't-1', body: 'Because.' });

    expect(queryClient.getQueryData(threadKey)).toEqual(THREAD);
    expect(isInvalidated(queryClient, threadsKey)).toBe(true);
  });

  it('names the conversation thread a comment was written from, and none when it has none', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse(ANSWER));
    const queryClient = seeded();
    const start = new MutationObserver(
      queryClient,
      startSessionCommentThreadOptions(client, queryClient, 'sess-1'),
    );
    const reply = new MutationObserver(
      queryClient,
      replyToSessionCommentThreadOptions(client, queryClient, 'sess-1'),
    );
    const sentBodies = () =>
      fetchFn.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));

    await start.mutate({
      path: PATH,
      target: { kind: 'node', id: 'api' },
      body: 'Why?',
      conversationThreadId: 4,
    });
    fetchFn.mockResolvedValue(jsonResponse(ANSWER));
    await reply.mutate({ path: PATH, threadId: 't-1', body: 'So?', conversationThreadId: 6 });
    fetchFn.mockResolvedValue(jsonResponse(ANSWER));
    await reply.mutate({ path: PATH, threadId: 't-1', body: 'Main.', conversationThreadId: null });

    expect(sentBodies()).toEqual([
      { target: { kind: 'node', id: 'api' }, body: 'Why?', conversation_thread_id: 4 },
      { body: 'So?', conversation_thread_id: 6 },
      { body: 'Main.' },
    ]);
  });

  it('marks the thread list stale once a thread is marked read', async () => {
    const { client } = clientAnswering(new Response(null, { status: 204 }));
    const queryClient = seeded();
    const mutation = new MutationObserver(
      queryClient,
      markSessionCommentThreadReadOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: PATH, threadId: 't-1' });

    expect(isInvalidated(queryClient, threadsKey)).toBe(true);
  });

  it('holds a resolved thread, marks its entry resolved at once and the list stale', async () => {
    const resolved: CommentThread = { ...THREAD, awaiting_reply: false, resolved: true };
    const { client } = clientAnswering(jsonResponse(resolved));
    const queryClient = seeded();
    const mutation = new MutationObserver(
      queryClient,
      resolveSessionCommentThreadOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: PATH, threadId: 't-1', resolved: true });

    expect(queryClient.getQueryData(threadKey)).toEqual(resolved);
    const listing = queryClient.getQueryData<SessionCommentThreadsResponse>(threadsKey);
    expect(listing?.threads[0]).toMatchObject({ id: 't-1', resolved: true });
    expect(isInvalidated(queryClient, threadsKey)).toBe(true);
  });
});
