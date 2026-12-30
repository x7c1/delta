import { http, HttpResponse, type RequestHandler } from 'msw';
import type {
  BoardEntry,
  BoardErrorBody,
  BoardLayout,
  BoardListResponse,
  BoardOpsRequest,
  BoardOpsResponse,
  BoardResponse,
  SaveBoardLayoutRequest,
} from '@delta/wire-gen';
import { mockBoardListVersion, mockBoardRevision } from './boardFixtures';
import { MockBoardOpsRefused, applyMockBoardOps, type MintMockBoardId } from './boardOps';
import type { HandlerContext } from './handlerContext';

/**
 * Whether an `If-None-Match` header names `tag` (a board's revision or a
 * listing's version): quoted or not, weak or not, among a comma-separated
 * list, or `*` — as the server matches it.
 */
function matchesTag(header: string | null, tag: string): boolean {
  if (header === null) {
    return false;
  }
  return header
    .split(',')
    .map((named) => named.trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1'))
    .some((named) => named === '*' || named === tag);
}

/** A board API error body with the server's status. */
export function boardError(status: number, body: BoardErrorBody) {
  return HttpResponse.json(body, { status });
}

/** A board id as the server accepts one. */
const BOARD_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The largest layout the server keeps, in bytes of its JSON text. */
const MAX_BOARD_LAYOUT_BYTES = 256 * 1024;

/** The longest `engine` the server keeps, in bytes. */
const MAX_BOARD_LAYOUT_ENGINE_BYTES = 64;

/**
 * The browser's board routes. The two that read boards answer over the
 * board files the store holds per session (`MockStore.boardFiles`), as the
 * server does: the list carries an unreadable file with why and its version
 * (also as the `ETag`, `304` to a matching `If-None-Match`), a read answers the board with
 * its revision (also as the `ETag`), `304` to a matching `If-None-Match`, and
 * `422 board_unreadable` with the server's message for a file that is not a
 * board. A batch of operations (`POST /api/sessions/{id}/board/ops`) is
 * applied to the file all or nothing, answered with the board as written,
 * and announced as a person's `board_changed`; a batch that breaks a rule is
 * refused with `422 board_ops_refused`. A delete
 * (`DELETE /api/sessions/{id}/board`) removes the file alone, keeping its
 * comments and layout, and is announced as a person's `board_deleted`. The kept layouts
 * (`/api/boards/{board_id}/layout`) answer from `MockStore.boardLayouts`, with
 * the server's checks and `404` when none is kept.
 */
export function boardHandlers({
  store,
  announceServerEvent,
}: HandlerContext): RequestHandler[] {
  const sessionExists = (id: string) =>
    store.sessions.some((entry) => entry.session.id === id);
  let minted = 0;
  const mint: MintMockBoardId = (prefix) => {
    minted += 1;
    return `${prefix}-mock${minted.toString(16).padStart(4, '0')}`;
  };

  return [
    http.get('*/api/sessions/:id/boards', ({ params, request }) => {
      const id = String(params.id);
      if (!sessionExists(id)) {
        return boardError(404, {
          error: `no session ${id}`,
          code: 'session_not_found',
        });
      }
      const files = [...(store.boardFiles[id] ?? [])].sort((a, b) =>
        a.path.localeCompare(b.path),
      );
      const boards: BoardEntry[] = files.map((file) =>
        'board' in file
          ? {
              state: 'readable',
              path: file.path,
              id: file.board.id,
              title: file.board.title,
            }
          : {
              state: 'unreadable',
              path: file.path,
              kind: file.unreadable.kind,
              error: file.unreadable.error,
            },
      );
      const truncated = false;
      const version = mockBoardListVersion(boards, truncated);
      const etag = `"${version}"`;
      if (matchesTag(request.headers.get('If-None-Match'), version)) {
        return new HttpResponse(null, { status: 304, headers: { ETag: etag } });
      }
      const body: BoardListResponse = { boards, truncated, version };
      return HttpResponse.json(body, { headers: { ETag: etag } });
    }),

    http.get('*/api/sessions/:id/board', ({ params, request }) => {
      const id = String(params.id);
      if (!sessionExists(id)) {
        return boardError(404, {
          error: `no session ${id}`,
          code: 'session_not_found',
        });
      }
      const path = new URL(request.url).searchParams.get('path') ?? '';
      const file = store.boardFiles[id]?.find((entry) => entry.path === path);
      if (file === undefined) {
        return boardError(404, {
          error: `no board at ${path}`,
          code: 'board_not_found',
        });
      }
      if (!('board' in file)) {
        return boardError(422, {
          error: file.unreadable.error,
          code: 'board_unreadable',
          kind: file.unreadable.kind,
        });
      }
      const revision = mockBoardRevision(file.board);
      const etag = `"${revision}"`;
      if (matchesTag(request.headers.get('If-None-Match'), revision)) {
        return new HttpResponse(null, { status: 304, headers: { ETag: etag } });
      }
      const body: BoardResponse = { board: file.board, revision };
      return HttpResponse.json(body, { headers: { ETag: etag } });
    }),

    http.post('*/api/sessions/:id/board/ops', async ({ params, request }) => {
      const id = String(params.id);
      if (!sessionExists(id)) {
        return boardError(404, {
          error: `no session ${id}`,
          code: 'session_not_found',
        });
      }
      const path = new URL(request.url).searchParams.get('path') ?? '';
      const files = store.boardFiles[id] ?? [];
      const at = files.findIndex((entry) => entry.path === path);
      const file = files[at];
      if (file === undefined) {
        return boardError(404, {
          error: `no board at ${path}`,
          code: 'board_not_found',
        });
      }
      if (!('board' in file)) {
        return boardError(422, {
          error: file.unreadable.error,
          code: 'board_unreadable',
          kind: file.unreadable.kind,
        });
      }
      const { ops } = (await request.json()) as BoardOpsRequest;
      let written: ReturnType<typeof applyMockBoardOps>;
      try {
        written = applyMockBoardOps(file.board, ops, mint);
      } catch (error) {
        if (error instanceof MockBoardOpsRefused) {
          return boardError(422, {
            error: error.message,
            code: 'board_ops_refused',
            kind: error.kind,
            index: error.index,
          });
        }
        throw error;
      }
      files[at] = { path, board: written.board };
      const revision = mockBoardRevision(written.board);
      announceServerEvent({
        kind: 'board_changed',
        session_id: id,
        path,
        revision,
        author: 'person',
      });
      const body: BoardOpsResponse = { ...written, revision };
      return HttpResponse.json(body);
    }),

    http.delete('*/api/sessions/:id/board', ({ params, request }) => {
      const id = String(params.id);
      if (!sessionExists(id)) {
        return boardError(404, {
          error: `no session ${id}`,
          code: 'session_not_found',
        });
      }
      const path = new URL(request.url).searchParams.get('path') ?? '';
      const files = store.boardFiles[id] ?? [];
      const at = files.findIndex((entry) => entry.path === path);
      if (at < 0) {
        return boardError(404, {
          error: `no board at ${path}`,
          code: 'board_not_found',
        });
      }
      files.splice(at, 1);
      announceServerEvent({
        kind: 'board_deleted',
        session_id: id,
        path,
        author: 'person',
      });
      return new HttpResponse(null, { status: 204 });
    }),

    http.get('*/api/boards/:boardId/layout', ({ params }) => {
      const boardId = String(params.boardId);
      if (!BOARD_ID.test(boardId)) {
        return HttpResponse.json({ error: `invalid board id ${boardId}` }, { status: 400 });
      }
      const kept = store.boardLayouts[boardId];
      if (kept === undefined) {
        return HttpResponse.json(
          { error: `no layout is kept for board ${boardId}` },
          { status: 404 },
        );
      }
      return HttpResponse.json(kept);
    }),

    http.put('*/api/boards/:boardId/layout', async ({ params, request }) => {
      const boardId = String(params.boardId);
      if (!BOARD_ID.test(boardId)) {
        return HttpResponse.json({ error: `invalid board id ${boardId}` }, { status: 400 });
      }
      const body = (await request.json()) as SaveBoardLayoutRequest;
      const { layout } = body as { layout: unknown };
      const engineBytes = new TextEncoder().encode(body.engine).length;
      if (body.engine.trim() === '' || engineBytes > MAX_BOARD_LAYOUT_ENGINE_BYTES) {
        return HttpResponse.json(
          {
            error:
              "invalid board layout: a board layout's `engine` must be non-blank and " +
              `at most ${MAX_BOARD_LAYOUT_ENGINE_BYTES} bytes`,
          },
          { status: 400 },
        );
      }
      if (typeof layout !== 'object' || layout === null || Array.isArray(layout)) {
        return HttpResponse.json(
          { error: "invalid board layout: a board layout's `layout` must be a JSON object" },
          { status: 400 },
        );
      }
      if (new TextEncoder().encode(JSON.stringify(layout)).length > MAX_BOARD_LAYOUT_BYTES) {
        return HttpResponse.json(
          { error: "invalid board layout: a board layout's `layout` is over the limit" },
          { status: 400 },
        );
      }
      const kept: BoardLayout = {
        engine: body.engine,
        layout: structuredClone(body.layout),
        updated_at: new Date().toISOString(),
      };
      store.boardLayouts[boardId] = kept;
      return new HttpResponse(null, { status: 204 });
    }),
  ];
}
