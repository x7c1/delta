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
import type { SessionId, ThreadId } from '@delta/model';
import type {
  BoardListResponse,
  BoardOp,
  BoardOpsResponse,
  BoardResponse,
  CommentTargetRef,
  CommentThread,
  SessionCommentThread,
  SessionCommentThreadsResponse,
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
 * A session's board files (`GET /api/sessions/{id}/boards`), revalidated by
 * the listing's version as {@link useSessionBoardQuery} revalidates a board by
 * its revision: every fetch after the first sends the version the cache holds
 * as `If-None-Match`, and a `304` answer keeps the held listing — the very
 * same object, so nothing that depends on it re-runs. Disabled while no
 * session is given.
 */
export function useSessionBoardsQuery(
  client: ApiClient,
  sessionId: SessionId | null,
  revalidation: BoardRevalidation,
): UseQueryResult<BoardListResponse> {
  const queryClient = useQueryClient();
  const queryKey =
    sessionId === null ? queryKeys.sessionBoardsNone : queryKeys.sessionBoards(sessionId);
  return useQuery({
    queryKey,
    queryFn:
      sessionId === null
        ? skipToken
        : async () => {
            const held = queryClient.getQueryData<BoardListResponse>(queryKey);
            const fresh = await client.getSessionBoards(sessionId, held?.version ?? null);
            if (fresh !== null) {
              return fresh;
            }
            // A `304` only answers a request that named a held version.
            if (held === undefined) {
              throw new Error(`the server answered 304 for the boards of ${sessionId}, which are not held`);
            }
            return held;
          },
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
 * then finds the revision already held and refetches nothing. The cached list
 * of the session's boards takes the answered title too, so a retitled board's
 * tab shows its new title at once rather than at the list's next read.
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
      queryClient.setQueryData<BoardListResponse>(
        queryKeys.sessionBoards(sessionId),
        (list) => list && retitled(list, path, board.title),
      );
    },
  };
}

/**
 * `list` with the readable board at `path` titled `title`: the very same
 * list when it already is, so nothing that depends on it re-runs.
 */
function retitled(list: BoardListResponse, path: string, title: string): BoardListResponse {
  const stale = list.boards.some(
    (entry) => entry.path === path && entry.state === 'readable' && entry.title !== title,
  );
  if (!stale) {
    return list;
  }
  return {
    ...list,
    boards: list.boards.map((entry) =>
      entry.path === path && entry.state === 'readable' ? { ...entry, title } : entry,
    ),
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

/**
 * The mutation behind {@link useDeleteSessionBoardMutation}, apart from the
 * hook so it can run without React. Its variable is the board's path. On
 * success the board leaves the cached list of the session's boards at once,
 * and the list is marked stale, as its `board_deleted` event would mark it.
 */
export function deleteSessionBoardOptions(
  client: ApiClient,
  queryClient: QueryClient,
  sessionId: SessionId,
): UseMutationOptions<void, Error, string> {
  return {
    mutationFn: (path) => client.deleteSessionBoard(sessionId, path),
    onSuccess: async (_, path) => {
      const listKey = queryKeys.sessionBoards(sessionId);
      await queryClient.cancelQueries({ queryKey: listKey, exact: true });
      queryClient.setQueryData<BoardListResponse>(listKey, (list) =>
        list && { ...list, boards: list.boards.filter((entry) => entry.path !== path) },
      );
      void queryClient.invalidateQueries({ queryKey: listKey, exact: true });
    },
  };
}

/**
 * Delete one of a session's board files
 * (`DELETE /api/sessions/{id}/board?path=`) as a person, taking it out of the
 * cached board list (see {@link deleteSessionBoardOptions}). A refused delete
 * is the mutation's error (an `ApiError` with the server's message).
 */
export function useDeleteSessionBoardMutation(
  client: ApiClient,
  sessionId: SessionId,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  return useMutation(deleteSessionBoardOptions(client, queryClient, sessionId));
}

/**
 * The comment threads of one of a session's boards
 * (`GET /api/sessions/{id}/board/threads?path=`), each saying whether the
 * person has an agent's comment in it to read. Refetched when a
 * `board_comments_changed` event names the board (see
 * `invalidateChangedBoardComments`). Disabled while no session or no path is
 * given.
 */
export function useSessionCommentThreadsQuery(
  client: ApiClient,
  sessionId: SessionId | null,
  path: string | null,
): UseQueryResult<SessionCommentThreadsResponse> {
  return useQuery({
    queryKey:
      sessionId === null || path === null
        ? queryKeys.sessionBoardThreadsNone
        : queryKeys.sessionBoardThreads(sessionId, path),
    queryFn:
      sessionId === null || path === null
        ? skipToken
        : () => client.getSessionCommentThreads(sessionId, path),
  });
}

/**
 * One comment thread of a session's board with all its comments
 * (`GET /api/sessions/{id}/board/threads/{thread_id}?path=`), refetched as
 * {@link useSessionCommentThreadsQuery} is. A thread whose target left
 * the board is the query's error (an `ApiError`, `404`). Disabled while no
 * session, path or thread is given.
 */
export function useSessionCommentThreadQuery(
  client: ApiClient,
  sessionId: SessionId | null,
  path: string | null,
  threadId: string | null,
): UseQueryResult<CommentThread> {
  return useQuery({
    queryKey:
      sessionId === null || path === null || threadId === null
        ? queryKeys.sessionBoardThreadNone
        : queryKeys.sessionBoardThread(sessionId, path, threadId),
    queryFn:
      sessionId === null || path === null || threadId === null
        ? skipToken
        : () => client.getSessionCommentThread(sessionId, path, threadId),
  });
}

/** A thread to start on a node, edge, lane or group of one of a session's boards. */
export interface StartSessionCommentThread {
  path: string;
  target: CommentTargetRef;
  body: string;
  /**
   * The session's conversation thread the comment was written from, which
   * the agent's notice goes to; `null` or absent for the session's main
   * thread.
   */
  conversationThreadId?: ThreadId | null;
}

/** A person's reply in one thread of one of a session's boards. */
export interface ReplyToSessionCommentThread {
  path: string;
  threadId: string;
  body: string;
  /** As {@link StartSessionCommentThread.conversationThreadId}. */
  conversationThreadId?: ThreadId | null;
}

/** The request field naming `conversationThreadId`, left out when there is none. */
function conversationThread(
  conversationThreadId: ThreadId | null | undefined,
): { conversation_thread_id?: number } {
  return conversationThreadId === null || conversationThreadId === undefined
    ? {}
    : { conversation_thread_id: conversationThreadId };
}

/** One thread of one of a session's boards, to be marked read. */
export interface SessionCommentThreadRef {
  path: string;
  threadId: string;
}

/** One thread of one of a session's boards, to be resolved or reopened. */
export interface ResolveSessionCommentThread {
  path: string;
  threadId: string;
  /** `true` to resolve it, `false` to reopen it. */
  resolved: boolean;
}

/**
 * Put the thread a person's comment was answered with into its cached query
 * (as reading the thread answers it, without whether the agent was told),
 * and mark the board's thread list stale, so a pane draws the write without
 * waiting for its `board_comments_changed` event.
 */
function holdAnsweredThread(
  queryClient: QueryClient,
  sessionId: SessionId,
  path: string,
  answer: SessionCommentThread,
): void {
  const { id, target, started_at, awaiting_reply, resolved, comments } = answer;
  queryClient.setQueryData<CommentThread>(queryKeys.sessionBoardThread(sessionId, path, id), {
    id,
    target,
    started_at,
    awaiting_reply,
    resolved,
    comments,
  });
  void queryClient.invalidateQueries({
    queryKey: queryKeys.sessionBoardThreads(sessionId, path),
    exact: true,
  });
}

/**
 * The mutation behind {@link useStartSessionCommentThreadMutation}, apart from
 * the hook so it can run without React.
 */
export function startSessionCommentThreadOptions(
  client: ApiClient,
  queryClient: QueryClient,
  sessionId: SessionId,
): UseMutationOptions<SessionCommentThread, Error, StartSessionCommentThread> {
  return {
    mutationFn: ({ path, target, body, conversationThreadId }) =>
      client.startSessionCommentThread(sessionId, path, {
        target,
        body,
        ...conversationThread(conversationThreadId),
      }),
    onSuccess: (thread, { path }) => {
      holdAnsweredThread(queryClient, sessionId, path, thread);
    },
  };
}

/**
 * Start a thread on a node, edge, lane or group of one of a session's boards with the
 * person's first comment (`POST /api/sessions/{id}/board/threads?path=`). A
 * refused target or body is the mutation's error (an `ApiError`, `422`).
 */
export function useStartSessionCommentThreadMutation(
  client: ApiClient,
  sessionId: SessionId,
): UseMutationResult<SessionCommentThread, Error, StartSessionCommentThread> {
  const queryClient = useQueryClient();
  return useMutation(startSessionCommentThreadOptions(client, queryClient, sessionId));
}

/**
 * The mutation behind {@link useReplyToSessionCommentThreadMutation}, apart
 * from the hook so it can run without React.
 */
export function replyToSessionCommentThreadOptions(
  client: ApiClient,
  queryClient: QueryClient,
  sessionId: SessionId,
): UseMutationOptions<SessionCommentThread, Error, ReplyToSessionCommentThread> {
  return {
    mutationFn: ({ path, threadId, body, conversationThreadId }) =>
      client.replyToSessionCommentThread(sessionId, path, threadId, {
        body,
        ...conversationThread(conversationThreadId),
      }),
    onSuccess: (thread, { path }) => {
      holdAnsweredThread(queryClient, sessionId, path, thread);
    },
  };
}

/**
 * Add the person's reply to a thread of one of a session's boards
 * (`POST /api/sessions/{id}/board/threads/{thread_id}/comments?path=`).
 */
export function useReplyToSessionCommentThreadMutation(
  client: ApiClient,
  sessionId: SessionId,
): UseMutationResult<SessionCommentThread, Error, ReplyToSessionCommentThread> {
  const queryClient = useQueryClient();
  return useMutation(replyToSessionCommentThreadOptions(client, queryClient, sessionId));
}

/**
 * The mutation behind {@link useMarkSessionCommentThreadReadMutation}, apart
 * from the hook so it can run without React. On success the board's thread
 * list is marked stale, so the thread stops showing as unread.
 */
export function markSessionCommentThreadReadOptions(
  client: ApiClient,
  queryClient: QueryClient,
  sessionId: SessionId,
): UseMutationOptions<void, Error, SessionCommentThreadRef> {
  return {
    mutationFn: ({ path, threadId }) =>
      client.markSessionCommentThreadRead(sessionId, path, threadId),
    onSuccess: async (_, { path }) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.sessionBoardThreads(sessionId, path),
        exact: true,
      });
    },
  };
}

/**
 * Mark a thread of one of a session's boards read by the person up to its
 * newest comment (`POST /api/sessions/{id}/board/threads/{thread_id}/read?path=`).
 */
export function useMarkSessionCommentThreadReadMutation(
  client: ApiClient,
  sessionId: SessionId,
): UseMutationResult<void, Error, SessionCommentThreadRef> {
  const queryClient = useQueryClient();
  return useMutation(markSessionCommentThreadReadOptions(client, queryClient, sessionId));
}

/**
 * The mutation behind {@link useResolveSessionCommentThreadMutation}, apart
 * from the hook so it can run without React. On success the answered thread
 * is put into its cached query, and its entry in the board's cached thread
 * list takes its new state at once, before the list is fetched again: a pane
 * moves the thread in or out of its resolved threads without waiting.
 */
export function resolveSessionCommentThreadOptions(
  client: ApiClient,
  queryClient: QueryClient,
  sessionId: SessionId,
): UseMutationOptions<CommentThread, Error, ResolveSessionCommentThread> {
  return {
    mutationFn: ({ path, threadId, resolved }) =>
      resolved
        ? client.resolveSessionCommentThread(sessionId, path, threadId)
        : client.reopenSessionCommentThread(sessionId, path, threadId),
    onSuccess: async (thread, { path }) => {
      queryClient.setQueryData<CommentThread>(
        queryKeys.sessionBoardThread(sessionId, path, thread.id),
        thread,
      );
      const listKey = queryKeys.sessionBoardThreads(sessionId, path);
      queryClient.setQueryData<SessionCommentThreadsResponse>(listKey, (held) =>
        held === undefined
          ? held
          : {
              threads: held.threads.map((entry) =>
                entry.id === thread.id
                  ? { ...entry, resolved: thread.resolved, awaiting_reply: thread.awaiting_reply }
                  : entry,
              ),
            },
      );
      await queryClient.invalidateQueries({ queryKey: listKey, exact: true });
    },
  };
}

/**
 * Resolve a thread of one of a session's boards for the person, or reopen it
 * (`POST /api/sessions/{id}/board/threads/{thread_id}/resolve?path=` or
 * `…/reopen?path=`).
 */
export function useResolveSessionCommentThreadMutation(
  client: ApiClient,
  sessionId: SessionId,
): UseMutationResult<CommentThread, Error, ResolveSessionCommentThread> {
  const queryClient = useQueryClient();
  return useMutation(resolveSessionCommentThreadOptions(client, queryClient, sessionId));
}
