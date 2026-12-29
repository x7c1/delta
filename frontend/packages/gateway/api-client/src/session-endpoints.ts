import type { SessionId, ThreadId } from '@delta/model';
import type {
  ConfirmAgentSettingsRequest,
  MessagesResponse,
  RemoveSessionResponse,
  SendsResponse,
  SessionsResponse,
  ThreadsResponse,
} from '@delta/wire-gen';
import { ApiTransport } from './http-transport';

/**
 * Sessions, their threads and the messages of a thread.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class SessionEndpoints extends ApiTransport {
  /**
   * `GET /api/sessions` — one page of sessions with their open flag and main
   * thread, ordered open-first: every live session, newest-created first, then
   * the closed ones, most-recently-active first. Pass the previous page's
   * `next_cursor` as `cursor` to fetch the following page; omit it for the
   * first page. `limit` caps the page's *closed* portion — the first page
   * additionally carries the whole live group. The cursor is opaque: echo it
   * back verbatim, never construct or parse one.
   */
  getSessions(
    params?: { cursor?: string; limit?: number },
  ): Promise<SessionsResponse> {
    // `request()` has no query-string helper, so build it manually with the
    // same encodeURIComponent style used by the path-segment endpoints above.
    const query: string[] = [];
    if (params?.cursor !== undefined) {
      query.push(`cursor=${encodeURIComponent(params.cursor)}`);
    }
    if (params?.limit !== undefined) {
      query.push(`limit=${encodeURIComponent(params.limit)}`);
    }
    const suffix = query.length > 0 ? `?${query.join('&')}` : '';
    return this.request<SessionsResponse>(`/api/sessions${suffix}`);
  }

  /** `POST /api/sessions/{id}/open` — resume a closed session (204). */
  openSession(sessionId: SessionId): Promise<void> {
    return this.requestNoContent(
      `/api/sessions/${encodeURIComponent(sessionId)}/open`,
      { method: 'POST' },
    );
  }

  /**
   * `POST /api/sessions/{id}/agent-settings/confirm` — start a session that
   * waits for the user to confirm the agent settings its branch changes (its
   * row's `agent_settings_confirmation`), bound to `commit`, the commit that
   * row showed (204). A `409` with code `agent_settings_not_awaited` means the
   * session no longer waits, or the branch moved to another commit.
   */
  confirmAgentSettings(sessionId: SessionId, commit: string): Promise<void> {
    const body: ConfirmAgentSettingsRequest = { commit };
    return this.requestNoContent(
      `/api/sessions/${encodeURIComponent(sessionId)}/agent-settings/confirm`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * `POST /api/sessions/{id}/agent-settings/refuse` — decline the agent
   * settings a waiting session's branch changes, which fails the session
   * without starting its agent (204). A `409` with code
   * `agent_settings_not_awaited` means the session no longer waits.
   */
  refuseAgentSettings(sessionId: SessionId): Promise<void> {
    return this.requestNoContent(
      `/api/sessions/${encodeURIComponent(sessionId)}/agent-settings/refuse`,
      { method: 'POST' },
    );
  }

  /** `POST /api/sessions/{id}/close` — close an open session (204). */
  closeSession(sessionId: SessionId): Promise<void> {
    return this.requestNoContent(
      `/api/sessions/${encodeURIComponent(sessionId)}/close`,
      { method: 'POST' },
    );
  }

  /**
   * `DELETE /api/sessions/{id}` — remove a closed session from Delta.
   *
   * Deletes the session's rows, the git worktree and `delta-<id>` branch Delta
   * created for it when they hold no work, and Delta's own clone it worked
   * from when no session uses it any more and it holds no work; the agent's
   * own transcript and state files stay. Answers what was removed and what was
   * kept, with why. Refused with a `409` — an
   * {@link ApiError} carrying `session_open` or `session_spawning` — while the
   * session is open or still starting; the navigator offers the action only on
   * a closed card, so that only answers a stale one.
   */
  deleteSession(sessionId: SessionId): Promise<RemoveSessionResponse> {
    return this.request<RemoveSessionResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' },
    );
  }

  /** `GET /api/sessions/{id}/threads` — a session's thread tree, by creation. */
  getSessionThreads(sessionId: SessionId): Promise<ThreadsResponse> {
    return this.request<ThreadsResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/threads`,
    );
  }

  /**
   * `GET /api/sessions/{id}/sends` — a session's open (non-terminal) sends,
   * oldest first: status `queued` (held until the session goes idle) or
   * `dispatched` (typed into the pane, awaiting transcript correlation). A
   * queued row with a non-null `held_at` is *held*: recovered either at
   * the server's boot from a dead process's `dispatched` state, or by the
   * echo deadline parking a send nothing was ever heard about. It never
   * auto-dispatches — it waits for an explicit {@link releaseSend} or
   * {@link cancelSend}.
   * The server-side truth behind the send-activity strip. An unknown id is a
   * `404` (e.g. a removed session), surfaced as {@link ApiError}.
   */
  getSessionSends(sessionId: SessionId): Promise<SendsResponse> {
    return this.request<SendsResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/sends`,
    );
  }

  /** `GET /api/threads/{id}/messages` — a thread's messages, ordered by seq. */
  getThreadMessages(threadId: ThreadId): Promise<MessagesResponse> {
    return this.request<MessagesResponse>(
      `/api/threads/${threadId}/messages`,
    );
  }
}
