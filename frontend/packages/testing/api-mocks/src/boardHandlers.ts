import { http, HttpResponse, type RequestHandler } from 'msw';
import type {
  BoardErrorBody,
  BoardListResponse,
  BoardResponse,
} from '@delta/wire-gen';
import { mockBoardRevision } from './boardFixtures';
import type { HandlerContext } from './handlerContext';

/**
 * Whether an `If-None-Match` header names `revision`: quoted or not, among a
 * comma-separated list, or `*` — as the server matches it.
 */
function matchesRevision(header: string | null, revision: string): boolean {
  if (header === null) {
    return false;
  }
  return header
    .split(',')
    .map((tag) => tag.trim().replace(/^"(.*)"$/, '$1'))
    .some((tag) => tag === '*' || tag === revision);
}

/** A board API error body with the server's status. */
function boardError(status: number, body: BoardErrorBody) {
  return HttpResponse.json(body, { status });
}

/**
 * The browser's two read-only board routes, over the board files the store
 * holds per session (`MockStore.boardFiles`). They answer as the server does:
 * the list carries an unreadable file with why, a read answers the board with
 * its revision (also as the `ETag`), `304` to a matching `If-None-Match`, and
 * `422 board_unreadable` with the server's message for a file that is not a
 * board.
 */
export function boardHandlers({ store }: HandlerContext): RequestHandler[] {
  const sessionExists = (id: string) =>
    store.sessions.some((entry) => entry.session.id === id);

  return [
    http.get('*/api/sessions/:id/boards', ({ params }) => {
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
      const body: BoardListResponse = {
        boards: files.map((file) =>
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
        ),
        truncated: false,
      };
      return HttpResponse.json(body);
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
      if (matchesRevision(request.headers.get('If-None-Match'), revision)) {
        return new HttpResponse(null, { status: 304, headers: { ETag: etag } });
      }
      const body: BoardResponse = { board: file.board, revision };
      return HttpResponse.json(body, { headers: { ETag: etag } });
    }),
  ];
}
