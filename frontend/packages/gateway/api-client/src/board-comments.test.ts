import { describe, expect, it, vi } from 'vitest';
import { MutationObserver, QueryClient } from '@tanstack/react-query';
import type {
  Discussion,
  SessionDiscussion,
  SessionDiscussionsResponse,
} from '@delta/wire-gen';
import { ApiClient } from './http';
import {
  markSessionDiscussionReadOptions,
  replyToSessionDiscussionOptions,
  resolveSessionDiscussionOptions,
  startSessionDiscussionOptions,
} from './board-queries';
import { queryKeys } from './query-keys';

const DISCUSSION: Discussion = {
  id: 't-1',
  target: { kind: 'node', node: { id: 'api', label: 'API' } },
  started_at: '2026-12-20T00:00:00Z',
  awaiting_reply: true,
  resolved: false,
  comments: [{ author: 'person', written_at: '2026-12-20T00:00:00Z', body: 'Why?' }],
};

const ANSWER: SessionDiscussion = { ...DISCUSSION, agent_notice: { status: 'sent' } };

const LISTING: SessionDiscussionsResponse = {
  discussions: [
    {
      id: 't-1',
      target: DISCUSSION.target,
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

const BASE = 'http://localhost/api/sessions/sess%201/board/discussions';
const QUERY = '?path=docs%2Fa%20b.board.json';

describe('ApiClient board comments', () => {
  it('lists the discussions of a session’s board', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse(LISTING));

    const result = await client.getSessionDiscussions('sess 1', 'docs/a b.board.json');

    expect(result).toEqual(LISTING);
    expect(fetchFn).toHaveBeenCalledWith(`${BASE}${QUERY}`, {
      cache: 'no-store',
    });
  });

  it('starts a discussion with the target and the body', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse(ANSWER));

    const result = await client.startSessionDiscussion('sess 1', 'docs/a b.board.json', {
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

  it('reads one discussion and replies to it', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse(DISCUSSION));
    await client.getSessionDiscussion('sess 1', 'docs/a b.board.json', 't-1');
    expect(fetchFn.mock.calls[0][0]).toBe(`${BASE}/t-1${QUERY}`);

    fetchFn.mockResolvedValue(jsonResponse(ANSWER));
    await client.replyToSessionDiscussion('sess 1', 'docs/a b.board.json', 't-1', {
      body: 'Because.',
    });
    const [url, init] = fetchFn.mock.calls[1] as [string, RequestInit];
    expect(url).toBe(`${BASE}/t-1/comments${QUERY}`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ body: 'Because.' });
  });

  it('marks a discussion read', async () => {
    const { client, fetchFn } = clientAnswering(new Response(null, { status: 204 }));

    await client.markSessionDiscussionRead('sess 1', 'docs/a b.board.json', 't-1');

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/t-1/read${QUERY}`);
    expect(init.method).toBe('POST');
  });

  it('resolves a discussion and reopens it', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse({ ...DISCUSSION, resolved: true }));

    const resolved = await client.resolveSessionDiscussion(
      'sess 1',
      'docs/a b.board.json',
      't-1',
    );
    expect(resolved.resolved).toBe(true);
    fetchFn.mockResolvedValue(jsonResponse(DISCUSSION));
    await client.reopenSessionDiscussion('sess 1', 'docs/a b.board.json', 't-1');

    const urls = fetchFn.mock.calls.map(([url, init]) => [url, (init as RequestInit).method]);
    expect(urls).toEqual([
      [`${BASE}/t-1/resolve${QUERY}`, 'POST'],
      [`${BASE}/t-1/reopen${QUERY}`, 'POST'],
    ]);
  });
});

describe('writing a session’s board comments', () => {
  const PATH = 'a.board.json';
  const discussionsKey = queryKeys.sessionBoardDiscussions('sess-1', PATH);
  const discussionKey = queryKeys.sessionBoardDiscussion('sess-1', PATH, 't-1');

  function seeded() {
    const queryClient = new QueryClient();
    queryClient.setQueryData(discussionsKey, LISTING);
    return queryClient;
  }

  const isInvalidated = (queryClient: QueryClient, key: readonly unknown[]) =>
    queryClient.getQueryState(key)?.isInvalidated;

  it('holds a started discussion and marks the discussion list stale', async () => {
    const { client } = clientAnswering(jsonResponse(ANSWER));
    const queryClient = seeded();
    const mutation = new MutationObserver(
      queryClient,
      startSessionDiscussionOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: PATH, target: { kind: 'node', id: 'api' }, body: 'Why?' });

    expect(queryClient.getQueryData(discussionKey)).toEqual(DISCUSSION);
    expect(isInvalidated(queryClient, discussionsKey)).toBe(true);
  });

  it('holds the replied discussion and marks the discussion list stale', async () => {
    const { client } = clientAnswering(jsonResponse(ANSWER));
    const queryClient = seeded();
    const mutation = new MutationObserver(
      queryClient,
      replyToSessionDiscussionOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: PATH, discussionId: 't-1', body: 'Because.' });

    expect(queryClient.getQueryData(discussionKey)).toEqual(DISCUSSION);
    expect(isInvalidated(queryClient, discussionsKey)).toBe(true);
  });

  it('names the conversation thread a comment was written from, and none when it has none', async () => {
    const { client, fetchFn } = clientAnswering(jsonResponse(ANSWER));
    const queryClient = seeded();
    const start = new MutationObserver(
      queryClient,
      startSessionDiscussionOptions(client, queryClient, 'sess-1'),
    );
    const reply = new MutationObserver(
      queryClient,
      replyToSessionDiscussionOptions(client, queryClient, 'sess-1'),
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
    await reply.mutate({ path: PATH, discussionId: 't-1', body: 'So?', conversationThreadId: 6 });
    fetchFn.mockResolvedValue(jsonResponse(ANSWER));
    await reply.mutate({ path: PATH, discussionId: 't-1', body: 'Main.', conversationThreadId: null });

    expect(sentBodies()).toEqual([
      { target: { kind: 'node', id: 'api' }, body: 'Why?', conversation_thread_id: 4 },
      { body: 'So?', conversation_thread_id: 6 },
      { body: 'Main.' },
    ]);
  });

  it('marks the discussion list stale once a discussion is marked read', async () => {
    const { client } = clientAnswering(new Response(null, { status: 204 }));
    const queryClient = seeded();
    const mutation = new MutationObserver(
      queryClient,
      markSessionDiscussionReadOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: PATH, discussionId: 't-1' });

    expect(isInvalidated(queryClient, discussionsKey)).toBe(true);
  });

  it('holds a resolved discussion, marks its entry resolved at once and the list stale', async () => {
    const resolved: Discussion = { ...DISCUSSION, awaiting_reply: false, resolved: true };
    const { client } = clientAnswering(jsonResponse(resolved));
    const queryClient = seeded();
    const mutation = new MutationObserver(
      queryClient,
      resolveSessionDiscussionOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: PATH, discussionId: 't-1', resolved: true });

    expect(queryClient.getQueryData(discussionKey)).toEqual(resolved);
    const listing = queryClient.getQueryData<SessionDiscussionsResponse>(discussionsKey);
    expect(listing?.discussions[0]).toMatchObject({ id: 't-1', resolved: true });
    expect(isInvalidated(queryClient, discussionsKey)).toBe(true);
  });
});
