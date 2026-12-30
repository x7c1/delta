import { describe, expect, it, vi } from 'vitest';
import { MutationObserver, QueryClient } from '@tanstack/react-query';
import type { BoardListResponse, BoardOpsResponse, BoardResponse } from '@delta/wire-gen';
import { ApiClient } from './http';
import { ApiError } from './errors';
import { applySessionBoardOpsOptions, deleteSessionBoardOptions } from './board-queries';
import { invalidateChangedSessionBoard } from './cache';
import { queryKeys } from './query-keys';

const BOARD: BoardResponse = {
  board: {
    id: 'b-1',
    title: 'Orders',
    groups: [],
    lanes: [],
    nodes: [{ id: 'a', label: 'A', note: null, lane: null, group: null }],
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
  it('lists a session’s boards, with no condition when none is held', async () => {
    const listing = { boards: [], truncated: false, version: 'v1' };
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(listing));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    const result = await client.getSessionBoards('sess 1');

    expect(result).toEqual(listing);
    expect(fetchFn).toHaveBeenCalledWith(
      'http://localhost/api/sessions/sess%201/boards',
      { cache: 'no-store' },
    );
  });

  it('revalidates a held listing version and answers null for a 304', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 304 }));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    const result = await client.getSessionBoards('sess-1', 'v1');

    expect(result).toBeNull();
    const init = fetchFn.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get('If-None-Match')).toBe('"v1"');
  });

  it('reads a board by its path, with no condition when none is held', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(BOARD));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    const result = await client.getSessionBoard('sess-1', 'docs/a b.board.json');

    expect(result).toEqual(BOARD);
    expect(fetchFn).toHaveBeenCalledWith(
      'http://localhost/api/sessions/sess-1/board?path=docs%2Fa%20b.board.json',
      { cache: 'no-store' },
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

const APPLIED: BoardOpsResponse = {
  board: {
    id: 'b-1',
    title: 'Orders',
    groups: [],
    lanes: [],
    nodes: [
      { id: 'a', label: 'A', note: null, lane: null, group: null },
      { id: 'b', label: 'B', note: null, lane: null, group: null },
    ],
    edges: [],
  },
  applied: [{ kind: 'node-added', id: 'b' }],
  revision: 'r2',
};

describe('changing a session’s board', () => {
  const OPS = [{ op: 'add-node', id: 'b', label: 'B' }] as const;

  it('posts the ops to the session’s board', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(APPLIED));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });

    const result = await client.applySessionBoardOps('sess 1', 'docs/a b.board.json', {
      ops: [...OPS],
    });

    expect(result).toEqual(APPLIED);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'http://localhost/api/sessions/sess%201/board/ops?path=docs%2Fa%20b.board.json',
    );
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({ ops: OPS });
  });

  it('puts the answered board and revision into the cached board query', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(APPLIED));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });
    const queryClient = new QueryClient();
    const boardKey = queryKeys.sessionBoard('sess-1', 'a.board.json');
    queryClient.setQueryData(boardKey, BOARD);
    const mutation = new MutationObserver(
      queryClient,
      applySessionBoardOpsOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: 'a.board.json', ops: [...OPS] });

    expect(fetchFn.mock.calls[0][0]).toBe(
      'http://localhost/api/sessions/sess-1/board/ops?path=a.board.json',
    );
    expect(queryClient.getQueryData(boardKey)).toEqual({
      board: APPLIED.board,
      revision: 'r2',
    });
  });

  it('gives the cached list the answered title of a retitled board', async () => {
    const retitled: BoardOpsResponse = {
      board: { ...BOARD.board, title: 'Checkout' },
      applied: [{ kind: 'board-set', id: 'b-1' }],
      revision: 'r2',
    };
    const fetchFn = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse(retitled)));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });
    const queryClient = new QueryClient();
    const listKey = queryKeys.sessionBoards('sess-1');
    const other = { state: 'readable', path: 'b.board.json', id: 'b-2', title: 'Other' } as const;
    const list: BoardListResponse = {
      boards: [{ state: 'readable', path: 'a.board.json', id: 'b-1', title: 'Orders' }, other],
      truncated: false,
      version: 'v1',
    };
    queryClient.setQueryData(listKey, list);
    const mutation = new MutationObserver(
      queryClient,
      applySessionBoardOpsOptions(client, queryClient, 'sess-1'),
    );

    await mutation.mutate({ path: 'a.board.json', ops: [{ op: 'set-board', title: 'Checkout' }] });

    expect(queryClient.getQueryData(listKey)).toEqual({
      boards: [{ state: 'readable', path: 'a.board.json', id: 'b-1', title: 'Checkout' }, other],
      truncated: false,
      version: 'v1',
    });

    // A write that leaves the title keeps the very same list.
    const held = queryClient.getQueryData(listKey);
    await mutation.mutate({ path: 'a.board.json', ops: [{ op: 'set-board', title: 'Checkout' }] });
    expect(queryClient.getQueryData(listKey)).toBe(held);
  });

  it('leaves the cached board alone when the batch is refused', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          error: 'operation 0: no node has id "ghost"',
          code: 'board_ops_refused',
          kind: 'unknown_node',
          index: 0,
        },
        422,
      ),
    );
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });
    const queryClient = new QueryClient();
    const boardKey = queryKeys.sessionBoard('sess-1', 'a.board.json');
    queryClient.setQueryData(boardKey, BOARD);
    const mutation = new MutationObserver(
      queryClient,
      applySessionBoardOpsOptions(client, queryClient, 'sess-1'),
    );

    await expect(
      mutation.mutate({
        path: 'a.board.json',
        ops: [{ op: 'remove-node', id: 'ghost' }],
      }),
    ).rejects.toMatchObject({ status: 422, kind: 'unknown_node' });
    expect(queryClient.getQueryData(boardKey)).toBe(BOARD);
  });
});

describe('deleting a session’s board', () => {
  it('sends the delete and takes the board out of the cached list', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });
    const queryClient = new QueryClient();
    const listKey = queryKeys.sessionBoards('sess 1');
    const other = { state: 'readable', path: 'b.board.json', id: 'b-2', title: 'Other' } as const;
    queryClient.setQueryData<BoardListResponse>(listKey, {
      boards: [{ state: 'readable', path: 'docs/a b.board.json', id: 'b-1', title: 'A' }, other],
      truncated: false,
      version: 'v1',
    });
    const mutation = new MutationObserver(
      queryClient,
      deleteSessionBoardOptions(client, queryClient, 'sess 1'),
    );

    await mutation.mutate('docs/a b.board.json');

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'http://localhost/api/sessions/sess%201/board?path=docs%2Fa%20b.board.json',
    );
    expect(init.method).toBe('DELETE');
    expect(queryClient.getQueryData(listKey)).toEqual({
      boards: [other],
      truncated: false,
      version: 'v1',
    });
  });

  it('keeps the cached list when the delete is refused', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: 'no board', code: 'board_not_found' }, 404));
    const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn });
    const queryClient = new QueryClient();
    const listKey = queryKeys.sessionBoards('sess-1');
    const list: BoardListResponse = {
      boards: [{ state: 'readable', path: 'a.board.json', id: 'b-1', title: 'A' }],
      truncated: false,
      version: 'v1',
    };
    queryClient.setQueryData(listKey, list);
    const mutation = new MutationObserver(
      queryClient,
      deleteSessionBoardOptions(client, queryClient, 'sess-1'),
    );

    await expect(mutation.mutate('a.board.json')).rejects.toMatchObject({ status: 404 });
    expect(queryClient.getQueryData(listKey)).toBe(list);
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
      { cache: 'no-store' },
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
      version: 'v1',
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
