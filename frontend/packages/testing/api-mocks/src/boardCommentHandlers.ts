import { http, HttpResponse, type RequestHandler } from 'msw';
import type {
  Board,
  CommentTarget,
  CommentTargetRef,
  Discussion,
  SessionCommentRequest,
  SessionDiscussion,
  SessionDiscussionsResponse,
  SessionStartDiscussionRequest,
} from '@delta/wire-gen';
import type { MockDiscussion } from './boardFixtures';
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

/** Whether the discussion is resolved. */
function isResolved(discussion: MockDiscussion): boolean {
  return discussion.resolved === true;
}

/** Whether the discussion is not resolved and its newest comment is a person's. */
function awaitsReply(discussion: MockDiscussion): boolean {
  return !isResolved(discussion) && discussion.comments.at(-1)?.author === 'person';
}

/** Whether the discussion holds an agent's comment the person has not read. */
function unread(discussion: MockDiscussion): boolean {
  return discussion.comments
    .slice(discussion.personRead)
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
 * The browser's discussion routes (`/api/sessions/{id}/board/discussions…`),
 * over the discussions the store keeps per board id (`MockStore.boardComments`)
 * and the boards in `MockStore.boardFiles`, as the server answers them: a
 * discussion whose target is not on the board is left out of the list and
 * answered `404 discussion_not_found`; a target the board does not have and an
 * empty or too long body are refused with `422 comment_refused`. A comment is
 * written as `person`, leaving the discussion read; the list says which
 * discussions hold an agent's comment the person has not read, and marking a
 * discussion read answers `204`. The person resolves and reopens a discussion,
 * answered with the discussion; a reply in a resolved discussion is refused
 * with `409 discussion_resolved`. Every comment, mark-read, resolve and reopen
 * is announced as `board_comments_changed`.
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

  const discussionsOf = (board: Board): MockDiscussion[] =>
    (store.boardComments[board.id] ??= []);

  /** The discussion with its target as the board names it, or `404`. */
  const shown = (
    board: Board,
    discussionId: string,
  ): { discussion: MockDiscussion; target: CommentTarget } | Response => {
    const discussion = discussionsOf(board).find((entry) => entry.id === discussionId);
    const target = discussion === undefined ? null : mention(board, discussion.target);
    if (discussion === undefined || target === null) {
      return boardError(404, {
        error: `no discussion ${discussionId}`,
        code: 'discussion_not_found',
      });
    }
    return { discussion, target };
  };

  const discussionBody = (discussion: MockDiscussion, target: CommentTarget): Discussion => ({
    id: discussion.id,
    target,
    started_at: discussion.started_at,
    awaiting_reply: awaitsReply(discussion),
    resolved: isResolved(discussion),
    comments: structuredClone(discussion.comments),
  });

  const answer = (discussion: MockDiscussion, target: CommentTarget) =>
    HttpResponse.json(discussionBody(discussion, target));

  /**
   * The answer to a person's comment: the discussion, and the agent told of it
   * (the mock has no agent that could not be).
   */
  const answerComment = (discussion: MockDiscussion, target: CommentTarget) => {
    const body: SessionDiscussion = {
      ...discussionBody(discussion, target),
      agent_notice: { status: 'sent' },
    };
    return HttpResponse.json(body);
  };

  /** Put `discussion` first, as the one written in most recently. */
  const wroteIn = (board: Board, discussion: MockDiscussion) => {
    const discussions = discussionsOf(board);
    discussions.splice(discussions.indexOf(discussion), 1);
    discussions.unshift(discussion);
  };

  const announce = (sessionId: string, path: string, discussionId: string) =>
    announceServerEvent({
      kind: 'board_comments_changed',
      session_id: sessionId,
      path,
      discussion_id: discussionId,
    });

  const refuse = (kind: string, error: string) =>
    boardError(422, { error, code: 'comment_refused', kind });

  return [
    http.get('*/api/sessions/:id/board/discussions', ({ params, request }) => {
      const found = boardOf(String(params.id), request);
      if (found instanceof Response) {
        return found;
      }
      const listed = discussionsOf(found.board).flatMap((discussion) => {
        const target = mention(found.board, discussion.target);
        const last = discussion.comments.at(-1);
        if (target === null || last === undefined) {
          return [];
        }
        return [
          {
            id: discussion.id,
            target,
            comments: discussion.comments.length,
            last_author: last.author,
            last_written_at: last.written_at,
            awaiting_reply: awaitsReply(discussion),
            resolved: isResolved(discussion),
            unread: unread(discussion),
          },
        ];
      });
      // Stable, so both the awaiting and the other discussions keep the
      // most-recent-first order.
      listed.sort((a, b) => Number(b.awaiting_reply) - Number(a.awaiting_reply));
      const body: SessionDiscussionsResponse = { discussions: listed };
      return HttpResponse.json(body);
    }),

    http.post('*/api/sessions/:id/board/discussions', async ({ params, request }) => {
      const id = String(params.id);
      const found = boardOf(id, request);
      if (found instanceof Response) {
        return found;
      }
      const { target, body } = (await request.json()) as SessionStartDiscussionRequest;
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
      const discussion: MockDiscussion = {
        id: `t-mock${minted.toString(16).padStart(4, '0')}`,
        target: structuredClone(target),
        started_at: now,
        comments: [{ author: 'person', written_at: now, body }],
        personRead: 1,
      };
      discussionsOf(found.board).unshift(discussion);
      announce(id, found.path, discussion.id);
      return answerComment(discussion, named);
    }),

    http.get('*/api/sessions/:id/board/discussions/:discussionId', ({ params, request }) => {
      const found = boardOf(String(params.id), request);
      if (found instanceof Response) {
        return found;
      }
      const read = shown(found.board, String(params.discussionId));
      return read instanceof Response ? read : answer(read.discussion, read.target);
    }),

    http.post(
      '*/api/sessions/:id/board/discussions/:discussionId/comments',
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
        const read = shown(found.board, String(params.discussionId));
        if (read instanceof Response) {
          return read;
        }
        const { discussion } = read;
        if (isResolved(discussion)) {
          return boardError(409, {
            error: `discussion ${discussion.id} is resolved: reopen it to reply`,
            code: 'discussion_resolved',
          });
        }
        discussion.comments.push({
          author: 'person',
          written_at: new Date().toISOString(),
          body,
        });
        discussion.personRead = discussion.comments.length;
        wroteIn(found.board, discussion);
        announce(id, found.path, discussion.id);
        return answerComment(discussion, read.target);
      },
    ),

    http.post('*/api/sessions/:id/board/discussions/:discussionId/read', ({ params, request }) => {
      const id = String(params.id);
      const found = boardOf(id, request);
      if (found instanceof Response) {
        return found;
      }
      const read = shown(found.board, String(params.discussionId));
      if (read instanceof Response) {
        return read;
      }
      read.discussion.personRead = read.discussion.comments.length;
      announce(id, found.path, read.discussion.id);
      return new HttpResponse(null, { status: 204 });
    }),

    ...(['resolve', 'reopen'] as const).map((action) =>
      http.post(`*/api/sessions/:id/board/discussions/:discussionId/${action}`, ({ params, request }) => {
        const id = String(params.id);
        const found = boardOf(id, request);
        if (found instanceof Response) {
          return found;
        }
        const read = shown(found.board, String(params.discussionId));
        if (read instanceof Response) {
          return read;
        }
        read.discussion.resolved = action === 'resolve';
        announce(id, found.path, read.discussion.id);
        return answer(read.discussion, read.target);
      }),
    ),
  ];
}
