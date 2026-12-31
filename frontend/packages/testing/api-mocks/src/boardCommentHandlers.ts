import { http, HttpResponse, type RequestHandler } from 'msw';
import type {
  Board,
  CommentTarget,
  CommentTargetRef,
  CommentThread,
  SessionCommentRequest,
  SessionCommentThread,
  SessionCommentThreadsResponse,
  SessionStartCommentThreadRequest,
} from '@delta/wire-gen';
import type { MockCommentThread } from './boardFixtures';
import { boardError } from './boardHandlers';
import type { HandlerContext } from './handlerContext';

/** The longest comment the server keeps, in characters. */
const MAX_COMMENT_BODY_CHARS = 4000;

/** `target` as the board names it now, or `null` when it is not on the board. */
function mention(board: Board, target: CommentTargetRef): CommentTarget | null {
  const label = (id: string) => board.nodes.find((node) => node.id === id)?.label;
  if (target.kind === 'node') {
    const found = label(target.id);
    return found === undefined
      ? null
      : { kind: 'node', node: { id: target.id, label: found } };
  }
  if (target.kind === 'lane') {
    const lane = board.lanes.find((entry) => entry.id === target.id);
    return lane === undefined
      ? null
      : { kind: 'lane', lane: { id: lane.id, label: lane.label } };
  }
  if (target.kind === 'group') {
    const group = board.groups.find((entry) => entry.id === target.id);
    return group === undefined
      ? null
      : { kind: 'group', group: { id: group.id, label: group.label } };
  }
  const edge = board.edges.find((entry) => entry.id === target.id);
  if (edge === undefined) {
    return null;
  }
  return {
    kind: 'edge',
    edge: {
      id: edge.id,
      from: { id: edge.from, label: label(edge.from) ?? '' },
      to: { id: edge.to, label: label(edge.to) ?? '' },
      label: edge.label,
    },
  };
}

/** Whether the thread is resolved. */
function isResolved(thread: MockCommentThread): boolean {
  return thread.resolved === true;
}

/** Whether the thread is not resolved and its newest comment is a person's. */
function awaitsReply(thread: MockCommentThread): boolean {
  return !isResolved(thread) && thread.comments.at(-1)?.author === 'person';
}

/** Whether the thread holds an agent's comment the person has not read. */
function unread(thread: MockCommentThread): boolean {
  return thread.comments
    .slice(thread.personRead)
    .some((comment) => comment.author === 'agent');
}

/** Why a body is refused, as the server's `kind`, or `null` when it is kept. */
function refusedBody(body: string): 'empty_body' | 'body_too_long' | null {
  if (body.trim() === '') {
    return 'empty_body';
  }
  return [...body].length > MAX_COMMENT_BODY_CHARS ? 'body_too_long' : null;
}

/**
 * The browser's comment-thread routes (`/api/sessions/{id}/board/threads…`),
 * over the threads the store keeps per board id (`MockStore.boardComments`)
 * and the boards in `MockStore.boardFiles`, as the server answers them: a
 * thread whose target is not on the board is left out of the list and
 * answered `404 thread_not_found`; a target the board does not have and an
 * empty or too long body are refused with `422 comment_refused`. A comment is
 * written as `person`, leaving the thread read; the list says which threads
 * hold an agent's comment the person has not read, and marking a thread read
 * answers `204`. The person resolves and reopens a thread, answered with
 * the thread; a reply in a resolved thread is refused with
 * `409 thread_resolved`. Every comment, mark-read, resolve and reopen is
 * announced as `board_comments_changed`.
 */
export function boardCommentHandlers({
  store,
  announceServerEvent,
}: HandlerContext): RequestHandler[] {
  let minted = 0;

  /**
   * The board at `?path=` in the session's working directory, or the error
   * response the server answers without one.
   */
  const boardOf = (id: string, request: Request): { board: Board; path: string } | Response => {
    if (!store.sessions.some((entry) => entry.session.id === id)) {
      return boardError(404, { error: `no session ${id}`, code: 'session_not_found' });
    }
    const path = new URL(request.url).searchParams.get('path') ?? '';
    const file = store.boardFiles[id]?.find((entry) => entry.path === path);
    if (file === undefined) {
      return boardError(404, { error: `no board at ${path}`, code: 'board_not_found' });
    }
    if (!('board' in file)) {
      return boardError(422, {
        error: file.unreadable.error,
        code: 'board_unreadable',
        kind: file.unreadable.kind,
      });
    }
    return { board: file.board, path };
  };

  const threadsOf = (board: Board): MockCommentThread[] =>
    (store.boardComments[board.id] ??= []);

  /** The thread with its target as the board names it, or `404`. */
  const shown = (
    board: Board,
    threadId: string,
  ): { thread: MockCommentThread; target: CommentTarget } | Response => {
    const thread = threadsOf(board).find((entry) => entry.id === threadId);
    const target = thread === undefined ? null : mention(board, thread.target);
    if (thread === undefined || target === null) {
      return boardError(404, {
        error: `no thread ${threadId}`,
        code: 'thread_not_found',
      });
    }
    return { thread, target };
  };

  const threadBody = (thread: MockCommentThread, target: CommentTarget): CommentThread => ({
    id: thread.id,
    target,
    started_at: thread.started_at,
    awaiting_reply: awaitsReply(thread),
    resolved: isResolved(thread),
    comments: structuredClone(thread.comments),
  });

  const answer = (thread: MockCommentThread, target: CommentTarget) =>
    HttpResponse.json(threadBody(thread, target));

  /**
   * The answer to a person's comment: the thread, and the agent told of it
   * (the mock has no agent that could not be).
   */
  const answerComment = (thread: MockCommentThread, target: CommentTarget) => {
    const body: SessionCommentThread = {
      ...threadBody(thread, target),
      agent_notice: { status: 'sent' },
    };
    return HttpResponse.json(body);
  };

  /** Put `thread` first, as the one written in most recently. */
  const wroteIn = (board: Board, thread: MockCommentThread) => {
    const threads = threadsOf(board);
    threads.splice(threads.indexOf(thread), 1);
    threads.unshift(thread);
  };

  const announce = (sessionId: string, path: string, threadId: string) =>
    announceServerEvent({
      kind: 'board_comments_changed',
      session_id: sessionId,
      path,
      thread_id: threadId,
    });

  const refuse = (kind: string, error: string) =>
    boardError(422, { error, code: 'comment_refused', kind });

  return [
    http.get('*/api/sessions/:id/board/threads', ({ params, request }) => {
      const found = boardOf(String(params.id), request);
      if (found instanceof Response) {
        return found;
      }
      const listed = threadsOf(found.board).flatMap((thread) => {
        const target = mention(found.board, thread.target);
        const last = thread.comments.at(-1);
        if (target === null || last === undefined) {
          return [];
        }
        return [
          {
            id: thread.id,
            target,
            comments: thread.comments.length,
            last_author: last.author,
            last_written_at: last.written_at,
            awaiting_reply: awaitsReply(thread),
            resolved: isResolved(thread),
            unread: unread(thread),
          },
        ];
      });
      // Stable, so both the awaiting and the other threads keep the most-recent-first order.
      listed.sort((a, b) => Number(b.awaiting_reply) - Number(a.awaiting_reply));
      const body: SessionCommentThreadsResponse = { threads: listed };
      return HttpResponse.json(body);
    }),

    http.post('*/api/sessions/:id/board/threads', async ({ params, request }) => {
      const id = String(params.id);
      const found = boardOf(id, request);
      if (found instanceof Response) {
        return found;
      }
      const { target, body } = (await request.json()) as SessionStartCommentThreadRequest;
      const bodyRefused = refusedBody(body);
      if (bodyRefused !== null) {
        return refuse(bodyRefused, `the comment is refused: ${bodyRefused}`);
      }
      const named = mention(found.board, target);
      if (named === null) {
        return refuse(
          `unknown_${target.kind}`,
          `the board has no ${target.kind} ${target.id}`,
        );
      }
      minted += 1;
      const now = new Date().toISOString();
      const thread: MockCommentThread = {
        id: `t-mock${minted.toString(16).padStart(4, '0')}`,
        target: structuredClone(target),
        started_at: now,
        comments: [{ author: 'person', written_at: now, body }],
        personRead: 1,
      };
      threadsOf(found.board).unshift(thread);
      announce(id, found.path, thread.id);
      return answerComment(thread, named);
    }),

    http.get('*/api/sessions/:id/board/threads/:threadId', ({ params, request }) => {
      const found = boardOf(String(params.id), request);
      if (found instanceof Response) {
        return found;
      }
      const read = shown(found.board, String(params.threadId));
      return read instanceof Response ? read : answer(read.thread, read.target);
    }),

    http.post(
      '*/api/sessions/:id/board/threads/:threadId/comments',
      async ({ params, request }) => {
        const id = String(params.id);
        const found = boardOf(id, request);
        if (found instanceof Response) {
          return found;
        }
        const { body } = (await request.json()) as SessionCommentRequest;
        const bodyRefused = refusedBody(body);
        if (bodyRefused !== null) {
          return refuse(bodyRefused, `the comment is refused: ${bodyRefused}`);
        }
        const read = shown(found.board, String(params.threadId));
        if (read instanceof Response) {
          return read;
        }
        const { thread } = read;
        if (isResolved(thread)) {
          return boardError(409, {
            error: `thread ${thread.id} is resolved: reopen it to reply`,
            code: 'thread_resolved',
          });
        }
        thread.comments.push({
          author: 'person',
          written_at: new Date().toISOString(),
          body,
        });
        thread.personRead = thread.comments.length;
        wroteIn(found.board, thread);
        announce(id, found.path, thread.id);
        return answerComment(thread, read.target);
      },
    ),

    http.post('*/api/sessions/:id/board/threads/:threadId/read', ({ params, request }) => {
      const id = String(params.id);
      const found = boardOf(id, request);
      if (found instanceof Response) {
        return found;
      }
      const read = shown(found.board, String(params.threadId));
      if (read instanceof Response) {
        return read;
      }
      read.thread.personRead = read.thread.comments.length;
      announce(id, found.path, read.thread.id);
      return new HttpResponse(null, { status: 204 });
    }),

    ...(['resolve', 'reopen'] as const).map((action) =>
      http.post(`*/api/sessions/:id/board/threads/:threadId/${action}`, ({ params, request }) => {
        const id = String(params.id);
        const found = boardOf(id, request);
        if (found instanceof Response) {
          return found;
        }
        const read = shown(found.board, String(params.threadId));
        if (read instanceof Response) {
          return read;
        }
        read.thread.resolved = action === 'resolve';
        announce(id, found.path, read.thread.id);
        return answer(read.thread, read.target);
      }),
    ),
  ];
}
