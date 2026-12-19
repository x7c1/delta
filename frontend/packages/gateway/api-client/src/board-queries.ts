import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import type { SessionId } from '@delta/model';
import type {
  BoardListResponse,
  BoardOp,
  BoardOpsResponse,
  BoardResponse,
} from '@delta/wire-gen';
import type { ApiClient } from './http';
import { queryKeys } from './query-keys';

/**
 * When a board query revalidates on its own, besides the invalidation a
 * `board_changed` event triggers (see `invalidateChangedSessionBoard`). The
 * caller decides: only the pane showing a board needs it fresh.
 */
export interface BoardRevalidation {
  /** Milliseconds between revalidations while the page is visible, or `false`. */
  refetchInterval: number | false;
  /** Whether to revalidate when the window regains focus. */
  refetchOnWindowFocus: boolean;
}

/**
 * A session's board files (`GET /api/sessions/{id}/boards`). Disabled while no
 * session is given.
 */
export function useSessionBoardsQuery(
  client: ApiClient,
  sessionId: SessionId | null,
  revalidation: BoardRevalidation,
): UseQueryResult<BoardListResponse> {
  return useQuery({
    queryKey:
      sessionId === null
        ? queryKeys.sessionBoardsNone
        : queryKeys.sessionBoards(sessionId),
    queryFn:
      sessionId === null ? skipToken : () => client.getSessionBoards(sessionId),
    ...revalidation,
  });
}

/**
 * One board of a session (`GET /api/sessions/{id}/board?path=`), revalidated
 * by its revision: every fetch after the first sends the revision the cache
 * holds as `If-None-Match`, and a `304` answer keeps the held response — the
 * very same object, so nothing that depends on the board re-runs. Disabled
 * while no session or no path is given.
 *
 * A board that cannot be read is the query's error (an `ApiError` with the
 * server's message). The last board read stays in `data` beside it, as
 * TanStack Query keeps it, and its revision is still sent, so a file restored
 * to that content is answered `304` and clears the error.
 */
export function useSessionBoardQuery(
  client: ApiClient,
  sessionId: SessionId | null,
  path: string | null,
  revalidation: BoardRevalidation,
): UseQueryResult<BoardResponse> {
  const queryClient = useQueryClient();
  const queryKey =
    sessionId === null || path === null
      ? queryKeys.sessionBoardNone
      : queryKeys.sessionBoard(sessionId, path);
  return useQuery({
    queryKey,
    queryFn:
      sessionId === null || path === null
        ? skipToken
        : async () => {
            const held = queryClient.getQueryData<BoardResponse>(queryKey);
            const fresh = await client.getSessionBoard(
              sessionId,
              path,
              held?.revision ?? null,
            );
            if (fresh !== null) {
              return fresh;
            }
            // A `304` only answers a request that named a held revision.
            if (held === undefined) {
              throw new Error(`the server answered 304 for ${path}, which is not held`);
            }
            return held;
          },
    ...revalidation,
  });
}

/** A batch of operations for one of a session's boards, by its path. */
export interface SessionBoardOps {
  path: string;
  ops: BoardOp[];
}

/**
 * The mutation behind {@link useApplySessionBoardOpsMutation}, apart from the
 * hook so it can run without React. On success the answered board and
 * revision become the cached board query's data, so a pane showing the board
 * draws the new version without waiting for the `board_changed` event — which
 * then finds the revision already held and refetches nothing.
 */
export function applySessionBoardOpsOptions(
  client: ApiClient,
  queryClient: QueryClient,
  sessionId: SessionId,
): UseMutationOptions<BoardOpsResponse, Error, SessionBoardOps> {
  return {
    mutationFn: ({ path, ops }) =>
      client.applySessionBoardOps(sessionId, path, { ops }),
    onSuccess: async ({ board, revision }, { path }) => {
      const queryKey = queryKeys.sessionBoard(sessionId, path);
      // A read in flight may have been answered before the write; drop it so
      // it cannot put the older board back over the written one.
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<BoardResponse>(queryKey, { board, revision });
    },
  };
}

/**
 * Change one of a session's boards (`POST /api/sessions/{id}/board/ops?path=`)
 * as a person, putting the answered board into the cached board query (see
 * {@link applySessionBoardOpsOptions}). A refused batch is the mutation's
 * error (an `ApiError` with the server's message) and changes nothing.
 */
export function useApplySessionBoardOpsMutation(
  client: ApiClient,
  sessionId: SessionId,
): UseMutationResult<BoardOpsResponse, Error, SessionBoardOps> {
  const queryClient = useQueryClient();
  return useMutation(applySessionBoardOpsOptions(client, queryClient, sessionId));
}
