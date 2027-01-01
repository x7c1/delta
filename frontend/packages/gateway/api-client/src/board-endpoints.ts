import type { SessionId } from '@delta/model';
import type {
  BoardLayout,
  BoardListResponse,
  BoardOpsRequest,
  BoardOpsResponse,
  BoardResponse,
  Discussion,
  SaveBoardLayoutRequest,
  SessionCommentRequest,
  SessionDiscussion,
  SessionDiscussionsResponse,
  SessionStartDiscussionRequest,
} from '@delta/wire-gen';
import { ApiError } from './errors';
import { SendEndpoints } from './send-endpoints';

/** The path of a session's board route, with the board's path as `?path=`. */
function sessionBoardRoute(sessionId: SessionId, route: string, path: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/${route}?path=${encodeURIComponent(path)}`;
}

/** The route of one discussion of a session's board, below `discussions/`. */
function discussionRoute(discussionId: string, rest = ''): string {
  return `board/discussions/${encodeURIComponent(discussionId)}${rest}`;
}

const JSON_POST = { method: 'POST', headers: { 'Content-Type': 'application/json' } };

/**
 * A session's boards, the discussions on them, and the layout the board
 * pane keeps for each.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class BoardEndpoints extends SendEndpoints {
  /**
   * `GET /api/sessions/{id}/boards` — the board files under the session's
   * working directory, sorted by path, with the listing's version. A file that
   * is not a readable board is listed with why rather than failing the list.
   * Given the version the caller holds, the request revalidates it with
   * `If-None-Match`, and `null` means the server answered `304`: the held
   * listing is still current.
   */
  async getSessionBoards(
    sessionId: SessionId,
    heldVersion: string | null = null,
  ): Promise<BoardListResponse | null> {
    const response = await this.send(
      `/api/sessions/${encodeURIComponent(sessionId)}/boards`,
      heldVersion === null
        ? undefined
        : { headers: { 'If-None-Match': `"${heldVersion}"` } },
      { allowNotModified: heldVersion !== null },
    );
    if (response.status === 304) {
      return null;
    }
    return (await response.json()) as BoardListResponse;
  }

  /**
   * `GET /api/sessions/{id}/board?path=` — one board and the revision of its
   * file. Given the revision the caller holds, the request revalidates it with
   * `If-None-Match`, and `null` means the server answered `304`: the held board
   * is still current. A file that cannot be read as a board is an
   * {@link ApiError} carrying the server's message (`422`, `board_unreadable`).
   */
  async getSessionBoard(
    sessionId: SessionId,
    path: string,
    heldRevision: string | null = null,
  ): Promise<BoardResponse | null> {
    const response = await this.send(
      `/api/sessions/${encodeURIComponent(sessionId)}/board?path=${encodeURIComponent(path)}`,
      heldRevision === null
        ? undefined
        : { headers: { 'If-None-Match': `"${heldRevision}"` } },
      { allowNotModified: heldRevision !== null },
    );
    if (response.status === 304) {
      return null;
    }
    return (await response.json()) as BoardResponse;
  }

  /**
   * `POST /api/sessions/{id}/board/ops?path=` — apply a batch of operations to
   * one of the session's boards, as a person's change. Answers the board as
   * written, what each operation did and the revision written. The batch is
   * atomic: a refused operation is an {@link ApiError} (`422`) and nothing is
   * written.
   */
  applySessionBoardOps(
    sessionId: SessionId,
    path: string,
    body: BoardOpsRequest,
  ): Promise<BoardOpsResponse> {
    return this.request<BoardOpsResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/board/ops?path=${encodeURIComponent(path)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * `DELETE /api/sessions/{id}/board?path=` — delete one of the session's
   * board files, as a person (`204`). Only the file goes: the discussions
   * and layout kept by the board's id stay, and come back with the file. A
   * path with no board file is an {@link ApiError} (`404`).
   */
  deleteSessionBoard(sessionId: SessionId, path: string): Promise<void> {
    return this.requestNoContent(sessionBoardRoute(sessionId, 'board', path), {
      method: 'DELETE',
    });
  }

  /**
   * `GET /api/sessions/{id}/board/discussions?path=` — the discussions on the
   * nodes, edges, lanes and groups the board has now, those awaiting the agent's reply first,
   * each saying whether it holds an agent's comment the person has not read.
   */
  getSessionDiscussions(
    sessionId: SessionId,
    path: string,
  ): Promise<SessionDiscussionsResponse> {
    return this.request<SessionDiscussionsResponse>(
      sessionBoardRoute(sessionId, 'board/discussions', path),
    );
  }

  /**
   * `POST /api/sessions/{id}/board/discussions?path=` — start a discussion on a
   * node, edge, lane or group of the board with the person's first comment;
   * answers the discussion and whether the session's agent was told of the
   * comment, on the conversation thread `conversation_thread_id` names (the
   * session's main thread when it is omitted). A target the board does not
   * have, an empty or too long body, or a conversation thread the session does
   * not have, is an {@link ApiError} (`422`, `comment_refused`).
   */
  startSessionDiscussion(
    sessionId: SessionId,
    path: string,
    body: SessionStartDiscussionRequest,
  ): Promise<SessionDiscussion> {
    return this.request<SessionDiscussion>(
      sessionBoardRoute(sessionId, 'board/discussions', path),
      { ...JSON_POST, body: JSON.stringify(body) },
    );
  }

  /**
   * `GET /api/sessions/{id}/board/discussions/{discussion_id}?path=` — one
   * discussion with all its comments, oldest first. A discussion the board does
   * not have, or whose target is not on it now, is an {@link ApiError} (`404`,
   * `discussion_not_found`).
   */
  getSessionDiscussion(
    sessionId: SessionId,
    path: string,
    discussionId: string,
  ): Promise<Discussion> {
    return this.request<Discussion>(sessionBoardRoute(sessionId, discussionRoute(discussionId), path));
  }

  /**
   * `POST /api/sessions/{id}/board/discussions/{discussion_id}/comments?path=`
   * — add the person's reply to the end of the discussion; answers the
   * discussion and whether the session's agent was told of the comment, on the
   * conversation thread `conversation_thread_id` names, as starting a
   * discussion does. A resolved discussion takes no reply: an {@link ApiError}
   * (`409`, `discussion_resolved`). An empty or too long body, or a
   * conversation thread the session does not have, is an {@link ApiError}
   * (`422`, `comment_refused`, with `kind` `empty_body`, `body_too_long` or
   * `conversation_thread_not_found`), and nothing is written. A discussion the
   * board does not have, or whose target is not on it now, is `404`
   * (`discussion_not_found`), as reading it is.
   */
  replyToSessionDiscussion(
    sessionId: SessionId,
    path: string,
    discussionId: string,
    body: SessionCommentRequest,
  ): Promise<SessionDiscussion> {
    return this.request<SessionDiscussion>(
      sessionBoardRoute(sessionId, discussionRoute(discussionId, '/comments'), path),
      { ...JSON_POST, body: JSON.stringify(body) },
    );
  }

  /**
   * `POST /api/sessions/{id}/board/discussions/{discussion_id}/read?path=` —
   * mark the discussion read by the person up to its newest comment (`204`).
   */
  markSessionDiscussionRead(
    sessionId: SessionId,
    path: string,
    discussionId: string,
  ): Promise<void> {
    return this.requestNoContent(
      sessionBoardRoute(sessionId, discussionRoute(discussionId, '/read'), path),
      { method: 'POST' },
    );
  }

  /**
   * `POST /api/sessions/{id}/board/discussions/{discussion_id}/resolve?path=` —
   * resolve the discussion for the person, which hides it from the agent's
   * listing without deleting it; answers the discussion.
   */
  resolveSessionDiscussion(
    sessionId: SessionId,
    path: string,
    discussionId: string,
  ): Promise<Discussion> {
    return this.request<Discussion>(
      sessionBoardRoute(sessionId, discussionRoute(discussionId, '/resolve'), path),
      { method: 'POST' },
    );
  }

  /**
   * `POST /api/sessions/{id}/board/discussions/{discussion_id}/reopen?path=` —
   * reopen a resolved discussion; answers the discussion.
   */
  reopenSessionDiscussion(
    sessionId: SessionId,
    path: string,
    discussionId: string,
  ): Promise<Discussion> {
    return this.request<Discussion>(
      sessionBoardRoute(sessionId, discussionRoute(discussionId, '/reopen'), path),
      { method: 'POST' },
    );
  }

  /**
   * `GET /api/boards/{board_id}/layout` — the layout the board pane last kept
   * for a board, by the board's own id, or `null` when none is kept (`404`).
   */
  getBoardLayout(boardId: string): Promise<BoardLayout | null> {
    const path = `/api/boards/${encodeURIComponent(boardId)}/layout`;
    return this.request<BoardLayout>(path).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) {
        return null;
      }
      throw error;
    });
  }

  /** `PUT /api/boards/{board_id}/layout` — keep a board's layout (`204`). */
  saveBoardLayout(boardId: string, body: SaveBoardLayoutRequest): Promise<void> {
    return this.requestNoContent(`/api/boards/${encodeURIComponent(boardId)}/layout`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
}
