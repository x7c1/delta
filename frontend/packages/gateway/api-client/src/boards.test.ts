import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { BoardResponse } from '@delta/wire-gen';
import { ApiClient } from './http';
import { ApiError } from './errors';
import { invalidateChangedSessionBoard } from './cache';
import { queryKeys } from './query-keys';

const BOARD: BoardResponse = {
  board: {
    id: 'b-1',
    title: 'Orders',
    nodes: [{ id: 'a', label: 'A', note: null }],
    edges: [],
  },
  revision: 'r1',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ApiClient boards', () => {
  it('lists a session’s boards', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(jsonResponse({ boards: [], truncated: false }));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    const result = await client.getSessionBoards('sess 1');

    expect(result).toEqual({ boards: [], truncated: false });
    expect(fetchFn).toHaveBeenCalledWith(
      'http://localhost/api/sessions/sess%201/boards',
      undefined,
    );
  });

  it('reads a board by its path, with no condition when none is held', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(BOARD));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    const result = await client.getSessionBoard('sess-1', 'docs/a b.board.json');

    expect(result).toEqual(BOARD);
    expect(fetchFn).toHaveBeenCalledWith(
      'http://localhost/api/sessions/sess-1/board?path=docs%2Fa%20b.board.json',
      undefined,
    );
  });

  it('revalidates a held revision and answers null for a 304', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 304 }));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    const result = await client.getSessionBoard('sess-1', 'a.board.json', 'r1');

    expect(result).toBeNull();
    const init = fetchFn.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get('If-None-Match')).toBe('"r1"');
  });

  it('throws the server’s message for a board it cannot read', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          error: 'not valid JSON: expected value at line 1',
          code: 'board_unreadable',
          kind: 'invalid_json',
        },
        422,
      ),
    );
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    const failure = client.getSessionBoard('sess-1', 'a.board.json', 'r1');

    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({
      status: 422,
      message: 'not valid JSON: expected value at line 1',
    });
  });
});

describe('ApiClient board layouts', () => {
  const KEPT = {
    engine: 'elk-layered/1',
    layout: { nodes: {} },
    updated_at: '2026-01-01T00:00:00Z',
  };

  it('reads the layout kept for a board id', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(KEPT));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    await expect(client.getBoardLayout('b-1')).resolves.toEqual(KEPT);
    expect(fetchFn).toHaveBeenCalledWith(
      'http://localhost/api/boards/b-1/layout',
      undefined,
    );
  });

  it('answers null when no layout is kept', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: 'no layout', code: null }, 404));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    await expect(client.getBoardLayout('b-1')).resolves.toBeNull();
  });

  it('throws any other failure', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: 'bad id', code: null }, 400));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    await expect(client.getBoardLayout('B')).rejects.toMatchObject({ status: 400 });
  });

  it('saves a layout with PUT', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    await client.saveBoardLayout('b-1', { engine: 'elk-layered/1', layout: { nodes: {} } });

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost/api/boards/b-1/layout');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({
      engine: 'elk-layered/1',
      layout: { nodes: {} },
    });
  });
});

describe('invalidateChangedSessionBoard', () => {
  function seeded() {
    const queryClient = new QueryClient();
    queryClient.setQueryData(queryKeys.sessionBoards('sess-1'), {
      boards: [],
      truncated: false,
    });
    queryClient.setQueryData(queryKeys.sessionBoard('sess-1', 'a.board.json'), BOARD);
    return queryClient;
  }

  const isInvalidated = (queryClient: QueryClient, key: readonly unknown[]) =>
    queryClient.getQueryState(key)?.isInvalidated;

  it('marks the list and the named board stale for a new revision', () => {
    const queryClient = seeded();

    invalidateChangedSessionBoard(queryClient, 'sess-1', 'a.board.json', 'r2');

    expect(isInvalidated(queryClient, queryKeys.sessionBoards('sess-1'))).toBe(true);
    expect(
      isInvalidated(queryClient, queryKeys.sessionBoard('sess-1', 'a.board.json')),
    ).toBe(true);
  });

  it('leaves a board that already holds the revision alone', () => {
    const queryClient = seeded();

    invalidateChangedSessionBoard(queryClient, 'sess-1', 'a.board.json', 'r1');

    expect(isInvalidated(queryClient, queryKeys.sessionBoards('sess-1'))).toBe(true);
    expect(
      isInvalidated(queryClient, queryKeys.sessionBoard('sess-1', 'a.board.json')),
    ).toBe(false);
  });
});
