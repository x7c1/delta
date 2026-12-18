import type { SessionId, ThreadId } from '@delta/model';
import type {
  AuthExchangeRequest,
  AuthExchangeResponse,
  BoardLayout,
  BoardListResponse,
  BoardOpsRequest,
  BoardOpsResponse,
  BoardResponse,
  CloneRepositoryRequest,
  CreateLaunchOptionRequest,
  CreateCloneRootRequest,
  CreatePromptTemplateRequest,
  CreateSendRequest,
  DeleteSnapshotRequest,
  EraseResponse,
  GitBranchesResponse,
  GitRepoResponse,
  LaunchOption,
  LaunchOptionsResponse,
  LaunchTrustRequest,
  LaunchTrustResponse,
  MessagesResponse,
  OpenCwdRequest,
  PermissionDecision,
  PermissionDecisionRequest,
  PromptTemplate,
  PromptTemplatesResponse,
  ProvidersResponse,
  PrunePreviewResponse,
  PruneSessionsRequest,
  PruneSessionsResponse,
  PullRequestsResponse,
  QuestionAnswerRequest,
  QuestionCancelRequest,
  RemoveWorktreeRequest,
  RepositoriesResponse,
  SaveBoardLayoutRequest,
  CloneRoot,
  CloneRootsResponse,
  LatestReleaseResponse,
  UpdateDownload,
  UpdateInstall,
  SendRequest,
  SendResponse,
  SendsResponse,
  SessionsResponse,
  StorageResponse,
  StorageWorktreesResponse,
  ThreadsResponse,
  UpdateLaunchOptionRequest,
  UpdatePromptTemplateRequest,
  VersionResponse,
  WorkdirListResponse,
  WorkdirRecentResponse,
} from '@delta/wire-gen';
import { ApiError, readError } from './errors';

/** The two PR-list lenses backed by the `gh search`-powered endpoint. */
export type PullRequestLens = 'reviewer' | 'author';

/**
 * The single place in the codebase where `fetch` is allowed. All REST calls to
 * the Delta server are confined to this module and return the generated
 * `@delta/wire-gen` types.
 */

export interface ApiClientOptions {
  /** Base URL for the REST surface. Defaults to a same-origin relative base. */
  baseUrl?: string;
  /** Injectable fetch, primarily for tests. Defaults to the global `fetch`. */
  fetchFn?: typeof fetch;
  /**
   * The per-run bearer token the server requires on every API call. When set,
   * it is sent as `Authorization: Bearer <token>` on every request. Omitted
   * (or empty) in mock mode, where no real backend is reached — absence just
   * means "attach nothing".
   */
  token?: string;
  /**
   * Called when the server answers `401`: the token is missing, or belongs to
   * an earlier run of the server (it mints a new one each start). The request
   * still fails with an {@link ApiError}; this only lets the app swap its UI
   * for the screen that asks for a new link. A refused WebSocket upgrade never
   * reaches it directly (see {@link ApiClient.recheckAuth}).
   */
  onUnauthorized?: () => void;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly token: string;
  private readonly onUnauthorized: () => void;
  /** The re-check in flight, shared by every socket that closed meanwhile. */
  private authRecheck: Promise<void> | null = null;

  constructor(options: ApiClientOptions = {}) {
    // Normalise away any trailing slash so we can concatenate paths directly.
    this.baseUrl = (options.baseUrl ?? '').replace(/\/$/, '');
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.token = options.token ?? '';
    this.onUnauthorized = options.onUnauthorized ?? (() => {});
  }

  /**
   * Merge the per-run bearer token into a request's headers. This is the single
   * chokepoint every REST call passes through, so setting it here covers the
   * whole surface. When no token is configured (mock mode) the request goes out
   * unchanged — absence means "attach nothing".
   */
  private authorized(init?: RequestInit): RequestInit | undefined {
    if (!this.token) {
      return init;
    }
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${this.token}`);
    return { ...init, headers };
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await this.send(path, init);
    return (await response.json()) as T;
  }

  /** Like {@link request} but for endpoints that reply `204 No Content`. */
  private async requestNoContent(
    path: string,
    init?: RequestInit,
  ): Promise<void> {
    await this.send(path, init);
  }

  /**
   * Send one authorized request, throwing an {@link ApiError} for a non-2xx
   * answer — after telling `onUnauthorized` about a `401`. With
   * `allowNotModified`, a `304` is handed back as is rather than thrown, for a
   * conditional request whose caller still holds the body.
   */
  private async send(
    path: string,
    init?: RequestInit,
    { allowNotModified = false }: { allowNotModified?: boolean } = {},
  ): Promise<Response> {
    const response = await this.fetchFn(
      `${this.baseUrl}${path}`,
      this.authorized(init),
    );
    if (allowNotModified && response.status === 304) {
      return response;
    }
    if (!response.ok) {
      if (response.status === 401) {
        this.onUnauthorized();
      }
      const { message, code } = await readError(response);
      throw new ApiError(response.status, message, code);
    }
    return response;
  }

  /**
   * Ask the server whether it still accepts the token, after a live socket
   * (`/ws`, `/comms`, `/pty`) closed without the app closing it.
   *
   * Those sockets present the token on the upgrade, and a server that refuses
   * it answers the upgrade with `401` — but a browser never tells the page why
   * an upgrade failed, so the socket just closes. One cheap authenticated
   * request (`GET /api/version`) tells a refused token apart: its `401` reaches
   * `onUnauthorized` like any other. Any other outcome — the token is fine, the
   * network is down, the server is restarting — resolves quietly, leaving the
   * socket's own reconnecting to deal with it.
   *
   * Sockets that close together (a server restart drops all of them) share
   * the one request in flight. Never rejects.
   */
  recheckAuth(): Promise<void> {
    this.authRecheck ??= this.send('/api/version')
      .then(
        () => undefined,
        (error: unknown) => {
          // A `401` was already reported by `send`; anything else is for the
          // socket's reconnecting to ride out, not for the gate.
          if (!(error instanceof ApiError && error.status === 401)) {
            console.debug('the auth re-check did not get through', error);
          }
        },
      )
      .finally(() => {
        this.authRecheck = null;
      });
    return this.authRecheck;
  }

  /**
   * `POST /api/auth/exchange` — trade the one-time code the page was opened
   * with for the server's per-run bearer token. Sent without a token (the page
   * has none yet) and without reporting a `401` to `onUnauthorized`: a used,
   * expired or unknown code answers `401`, which the caller handles itself
   * through the thrown {@link ApiError}.
   */
  async exchangeAuthCode(code: string): Promise<string> {
    const body: AuthExchangeRequest = { code };
    const response = await this.fetchFn(`${this.baseUrl}/api/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const { message, code: errorCode } = await readError(response);
      throw new ApiError(response.status, message, errorCode);
    }
    const { token } = (await response.json()) as AuthExchangeResponse;
    return token;
  }

  /**
   * `GET /api/sessions` — one page of sessions with their open flag and main
   * thread, ordered open-first: every live session, then the closed ones, each
   * group most-recently-active first. Pass the previous page's `next_cursor` as
   * `cursor` to fetch the following page; omit it for the first page. `limit`
   * caps the page's *closed* portion — the first page additionally carries the
   * whole live group. The cursor is opaque: echo it back verbatim, never
   * construct or parse one.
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

  /** `POST /api/sessions/{id}/close` — close an open session (204). */
  closeSession(sessionId: SessionId): Promise<void> {
    return this.requestNoContent(
      `/api/sessions/${encodeURIComponent(sessionId)}/close`,
      { method: 'POST' },
    );
  }

  /**
   * `DELETE /api/sessions/{id}` — remove a closed session from Delta (204).
   *
   * Deletes the session's rows, and the git worktree and `delta-<id>` branch
   * Delta created for it when they hold no work; the agent's own transcript and
   * state files stay. Refused with a `409` — an
   * {@link ApiError} carrying `session_open` or `session_spawning` — while the
   * session is open or still starting; the navigator offers the action only on
   * a closed card, so that only answers a stale one.
   */
  deleteSession(sessionId: SessionId): Promise<void> {
    return this.requestNoContent(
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

  /**
   * `GET /api/sessions/{id}/boards` — the board files under the session's
   * working directory, sorted by path. A file that is not a readable board is
   * listed with why rather than failing the list.
   */
  getSessionBoards(sessionId: SessionId): Promise<BoardListResponse> {
    return this.request<BoardListResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/boards`,
    );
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

  /** `GET /api/threads/{id}/messages` — a thread's messages, ordered by seq. */
  getThreadMessages(threadId: ThreadId): Promise<MessagesResponse> {
    return this.request<MessagesResponse>(
      `/api/threads/${threadId}/messages`,
    );
  }

  /**
   * `POST /api/sends` — enqueue a send against an existing thread or spawn a new
   * session. The body is the discriminated {@link SendRequest} target; a branch
   * send sets `semantic_parent_uuid` on a {@link SendToThread} target.
   */
  createSend(body: SendRequest): Promise<SendResponse> {
    // The discriminated SendRequest narrows the flat wire shape; this
    // annotation keeps the narrowing assignable to the generated contract.
    const wireBody: CreateSendRequest = body;
    return this.request<SendResponse>('/api/sends', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(wireBody),
    });
  }

  /**
   * `POST /api/launch-trust` — whether a new worktree session needs the user's
   * confirmation before Claude Code's trust is pre-accepted for its worktree
   * (the repository is not trusted yet, or the branch changes agent
   * configuration), with the diff to show. Creates nothing; a remote start
   * point is fetched first, so this can take as long as a `git fetch`.
   */
  checkLaunchTrust(body: LaunchTrustRequest): Promise<LaunchTrustResponse> {
    return this.request<LaunchTrustResponse>('/api/launch-trust', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `POST /api/sends/{id}/cancel` — cancel a `queued` or `dispatched` send
   * (204). The row flips to `cancelled` and drops out of the open-send list;
   * a dispatched send the turn machine is awaiting is discarded with an
   * `Escape` injection into the pane. A `409` (`send_not_cancellable`) fires
   * only when the send never existed, is already terminal (matched or
   * cancelled), or its echo already arrived (the in-flight turn owns it) —
   * surfaced as {@link ApiError} for the caller to show before the pending
   * strip reconciles from a refetch.
   */
  cancelSend(sendId: number): Promise<void> {
    return this.requestNoContent(`/api/sends/${sendId}/cancel`, {
      method: 'POST',
    });
  }

  /**
   * `POST /api/sends/{id}/release` — release a *held* send into the
   * normal queued flow (204). A held send (its `held_at` is non-null)
   * was recovered from a `dispatched` state — either at the server's boot,
   * from a dead process, or by the echo deadline parking it — and never
   * auto-dispatches; this is the explicit Send action on such a row. The
   * server first ensures the owning session is open — resuming it when it is
   * closed, the normal state right after a restart — so a release never strands the
   * send in a session nothing reopens. On success the marker clears and the
   * send dispatches through the normal queued path: immediately when the
   * session was already open and idle, or once the just-resumed session
   * settles (a `send_dispatched` event follows either way); mid-turn it
   * waits for the turn end. A `409` (`send_not_releasable`) fires when the
   * send never existed, was never held, is already released, or has
   * since been cancelled; a failed resume surfaces its own error (e.g.
   * `409` `resume_unavailable`) with the marker untouched, so the release
   * can be retried — each surfaced as {@link ApiError} for the caller to
   * show before the send-activity strip reconciles from a refetch.
   */
  releaseSend(sendId: number): Promise<void> {
    return this.requestNoContent(`/api/sends/${sendId}/release`, {
      method: 'POST',
    });
  }

  /**
   * `POST /api/sessions/{id}/stop-turn` — stop a Claude session's in-flight
   * turn (204): the server presses Escape in the session's pane, like the user
   * would in the terminal, and ends the turn without waiting for an interrupt
   * marker — Claude Code leaves none (and fires no `Stop` hook) when the prompt
   * was cancelled before any reply streamed, so later sends would otherwise
   * wait `queued` behind it forever. On success the server broadcasts
   * `turn_interrupted`, then `send_dispatched` when a queued send went out. A
   * `409` (`turn_not_stoppable`) fires when the session has no in-flight turn
   * of a live pane (idle, still awaiting a dispatched send's echo, closed, or
   * terminal-less), surfaced as {@link ApiError}.
   */
  stopTurn(sessionId: SessionId): Promise<void> {
    return this.requestNoContent(
      `/api/sessions/${encodeURIComponent(sessionId)}/stop-turn`,
      { method: 'POST' },
    );
  }

  /**
   * `POST /api/open-cwd` — launch an external tool (currently only VS Code)
   * against a session's cwd. The request `path` must be a path Delta has
   * already surfaced (a `session.cwd`, `session.requested_workdir`, or
   * `message.cwd`); the server rejects anything else with a `400`
   * (`open_cwd_path_not_allowed`) so a hand-crafted request cannot point the
   * editor at an arbitrary directory. `handler` selects which tool to
   * launch; omit for the default (`vscode`). A `500` may report a stable
   * code — `open_cwd_command_not_found` when the tool binary is missing
   * from `PATH`, or `open_cwd_spawn_failed` for any other spawn error.
   * Success is `204 No Content`; the browser shows no toast on success.
   */
  openCwd(body: OpenCwdRequest): Promise<void> {
    return this.requestNoContent('/api/open-cwd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `POST /api/permissions/{id}/decision` — answer a pending tool-permission
   * request (204). The decision wakes the blocked `PermissionRequest` hook,
   * so the tool proceeds (or is denied) without touching the TUI prompt. A
   * `409` with code `permission_not_pending` means no browser decision can
   * reach the request anymore, surfaced as {@link ApiError}.
   *
   * `'allow_for_session'` is **not** accepted by every provider: only one whose
   * `ProviderCapabilities.has_allow_for_session` is `true`. Sending it to any
   * other is a `400` with code `permission_decision_unsupported` — nothing is
   * mutated and the request stays answerable with `'allow'` or `'deny'`, so a
   * caller offering that choice gates it on the capability and treats the `400`
   * as "retire that option", not as a dead request.
   */
  decidePermission(
    requestId: number,
    decision: PermissionDecision,
  ): Promise<void> {
    const body: PermissionDecisionRequest = { decision };
    return this.requestNoContent(
      `/api/permissions/${requestId}/decision`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * `POST /api/sessions/{id}/questions/{requestId}/answer` — answer a pending
   * `AskUserQuestion` (204). The server turns the per-question selected option
   * indices into the exact TUI keystrokes and injects them into the session's
   * pane; the card then clears when the resulting `tool_result` resolves the
   * question's request row. A `409` (`question_not_pending`) means the question
   * can no longer be answered from the UI, and a `400` that the selection was
   * malformed — both surface as {@link ApiError}, and the card keeps its
   * answer-in-the-terminal fallback. `selections[q]` lists the chosen 0-based
   * option indices for question `q`.
   */
  answerQuestion(
    sessionId: SessionId,
    requestId: number,
    selections: number[][],
  ): Promise<void> {
    const body: QuestionAnswerRequest = { selections };
    return this.requestNoContent(
      `/api/sessions/${sessionId}/questions/${requestId}/answer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * `POST /api/sessions/{id}/questions/cancel` — cancel a pending
   * `AskUserQuestion` (204). The sibling of {@link answerQuestion}: the server
   * injects a single `Escape` into the session's pane, which cancels the whole
   * call; the card then clears when the resulting `is_error` `tool_result`
   * resolves the question's request row. A `409` (`question_not_pending`) means
   * the question can no longer be cancelled from the UI — surfaced as
   * {@link ApiError}, and the card keeps its cancel-in-the-terminal fallback.
   * Cancel carries no selection, so `requestId` rides in the body.
   */
  cancelQuestion(sessionId: SessionId, requestId: number): Promise<void> {
    const body: QuestionCancelRequest = { request_id: requestId };
    return this.requestNoContent(
      `/api/sessions/${sessionId}/questions/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * `GET /api/workdir/list` — one level of a directory browse for the
   * new-session working-directory picker: the listed `path`, its `parent`
   * (`null` at a filesystem root), and its immediate subdirectories. Omitting
   * `path` lists `$HOME`. Dot-directories are hidden unless `includeHidden`
   * is set (sent as `hidden=true`). A missing/non-directory path is `400`, a
   * permission denial `403` — both surface as {@link ApiError}.
   */
  getWorkdirList(
    path?: string,
    includeHidden = false,
  ): Promise<WorkdirListResponse> {
    // `request()` has no query-string helper, so build it manually with the
    // same encodeURIComponent style as `getSessions`.
    const query: string[] = [];
    if (path !== undefined) {
      query.push(`path=${encodeURIComponent(path)}`);
    }
    if (includeHidden) {
      query.push('hidden=true');
    }
    const suffix = query.length > 0 ? `?${query.join('&')}` : '';
    return this.request<WorkdirListResponse>(`/api/workdir/list${suffix}`);
  }

  /**
   * `GET /api/workdir/recent` — recently-used working directories, most-recent
   * first, for the new-session picker's "Recent" list.
   */
  getWorkdirRecent(): Promise<WorkdirRecentResponse> {
    return this.request<WorkdirRecentResponse>('/api/workdir/recent');
  }

  /**
   * `GET /api/repositories` — registered repositories for the new-session
   * Repository tab, most-recently-active first. Each entry bundles its
   * known clones (one per `(repo_root, requested_workdir)` pair) under a
   * single identity key derived from the repo's `origin` URL. Clones
   * whose path no longer exists on disk are filtered out server-side.
   */
  getRepositories(): Promise<RepositoriesResponse> {
    return this.request<RepositoriesResponse>('/api/repositories');
  }

  /**
   * `GET /api/prs?lens=…` — open pull requests for the new-session PR
   * tab, one of two lenses:
   *
   * - `reviewer` — open PRs that requested the authenticated user's
   *   review, drafts excluded;
   * - `author` — open PRs the authenticated user authored, drafts
   *   included.
   *
   * The server reports `gh_available: false` when the `gh` CLI is not
   * installed or `gh auth status` fails, so a host without gh still
   * returns 200 with an empty list — the PR tab renders an inline
   * "run `gh auth login`" hint rather than treating it as an error.
   * Each row carries `has_local_clone` derived by the use case so the
   * UI can gate the click → composer pre-fill.
   */
  getPullRequests(lens: PullRequestLens): Promise<PullRequestsResponse> {
    return this.request<PullRequestsResponse>(
      `/api/prs?lens=${encodeURIComponent(lens)}`,
    );
  }

  /**
   * `GET /api/workdir/git` — whether a directory is inside a git repository.
   * `repo_root` is `null` when it is not, and `default_branch` carries the
   * repository's default branch short name when known. Computed without any
   * network access, so it is cheap enough to run as soon as a directory is
   * selected (used to decide whether to offer the worktree option). The picker
   * builds the query string with the same `encodeURIComponent` style as
   * {@link getWorkdirList}.
   *
   * A non-git path is NOT an error — it answers `repo_root: null`. The one
   * failure is a blank `path` (the server trims before checking), which is a
   * `400` surfaced as {@link ApiError}.
   */
  getGitRepoInfo(path: string): Promise<GitRepoResponse> {
    return this.request<GitRepoResponse>(
      `/api/workdir/git?path=${encodeURIComponent(path)}`,
    );
  }

  /**
   * `GET /api/workdir/git/branches` — the remote branches of the repository
   * containing `path`, reflecting a fresh `git fetch` (so it is slow-ish; call
   * it lazily, only when the user opens the remote-branch picker). A non-git
   * path is a `400`, and so is a blank one (the server trims before checking);
   * both are surfaced as {@link ApiError}.
   */
  getGitBranches(path: string): Promise<GitBranchesResponse> {
    return this.request<GitBranchesResponse>(
      `/api/workdir/git/branches?path=${encodeURIComponent(path)}`,
    );
  }

  /**
   * `GET /api/launch-options` — the registered launch options for the settings
   * screen to manage: the rows Delta ships first, in its declared-catalog
   * order, then the ones the user registered, newest first. Each row's
   * `builtin` flag tells the two apart; a built-in cannot be deleted (see
   * {@link deleteLaunchOption}).
   */
  getLaunchOptions(): Promise<LaunchOptionsResponse> {
    return this.request<LaunchOptionsResponse>('/api/launch-options');
  }

  /**
   * `POST /api/launch-options` — register a custom launch option. `name` (the
   * flag) is required; `label` and `value` are optional. A blank `name` is a
   * `400`, surfaced as {@link ApiError}. Returns the created record.
   */
  createLaunchOption(
    body: CreateLaunchOptionRequest,
  ): Promise<LaunchOption> {
    return this.request<LaunchOption>('/api/launch-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `PATCH /api/launch-options/{id}` — set a launch option's `default_enabled`
   * flag in place (id and `created_at` are preserved). An unknown id is a `404`,
   * surfaced as {@link ApiError}. Returns the updated record.
   *
   * Works on a row Delta ships too: `default_enabled` is the one field of a
   * built-in that is the user's to set.
   */
  updateLaunchOption(
    id: number,
    body: UpdateLaunchOptionRequest,
  ): Promise<LaunchOption> {
    return this.request<LaunchOption>(`/api/launch-options/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `DELETE /api/launch-options/{id}` — remove a registered launch option
   * (204). Deleting an unknown id is a no-op, so this is idempotent.
   *
   * A row Delta ships (`builtin: true`) is refused with a `409`, surfaced as an
   * {@link ApiError}: the declared catalog owns those rows. The Settings list
   * renders no delete control on them, so this only answers a stale list.
   */
  deleteLaunchOption(id: number): Promise<void> {
    return this.requestNoContent(`/api/launch-options/${id}`, {
      method: 'DELETE',
    });
  }

  /**
   * `GET /api/prompt-templates` — the registered prompt templates (named blocks
   * of instruction text for the composer), oldest first. Global rather than
   * provider-scoped: the text is prose, so the same template applies to every
   * provider.
   */
  getPromptTemplates(): Promise<PromptTemplatesResponse> {
    return this.request<PromptTemplatesResponse>('/api/prompt-templates');
  }

  /**
   * `POST /api/prompt-templates` — register a prompt template. `label` and
   * `text` are both required and must be non-blank once trimmed; a blank one is
   * a `400`, surfaced as {@link ApiError}. `text` is stored verbatim, so its own
   * leading/trailing newlines survive. Returns the created record.
   */
  createPromptTemplate(
    body: CreatePromptTemplateRequest,
  ): Promise<PromptTemplate> {
    return this.request<PromptTemplate>('/api/prompt-templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `PATCH /api/prompt-templates/{id}` — replace a template's `label` and
   * `text` in place (id and `created_at` are preserved, `updated_at` is
   * re-stamped). Both fields are required: this is a full replacement of the
   * editable content, not a partial patch. A blank field is a `400` and an
   * unknown id a `404`, both surfaced as {@link ApiError}. Returns the updated
   * record.
   */
  updatePromptTemplate(
    id: number,
    body: UpdatePromptTemplateRequest,
  ): Promise<PromptTemplate> {
    return this.request<PromptTemplate>(`/api/prompt-templates/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `DELETE /api/prompt-templates/{id}` — remove a registered prompt template
   * (204). Deleting an unknown id is a no-op, so this is idempotent.
   */
  deletePromptTemplate(id: number): Promise<void> {
    return this.requestNoContent(`/api/prompt-templates/${id}`, {
      method: 'DELETE',
    });
  }

  /**
   * `POST /api/repositories/clone` — clone a repository the user has no local
   * clone of into a registered clone root (`202`, no body).
   *
   * The clone runs as a background job on the server: the outcome arrives on
   * `/ws` as `repository_clone_completed` / `repository_clone_failed`, never in
   * this response. Requesting a destination that is already being cloned joins
   * that job rather than starting a second one, so a double-click is harmless.
   *
   * An unregistered `clone_root` is a `400` with code
   * `clone_root_not_registered`; an existing `<clone_root>/<repo_name>` is a
   * `409` with code `clone_dest_exists`. Both surface as {@link ApiError}.
   */
  cloneRepository(body: CloneRepositoryRequest): Promise<void> {
    return this.requestNoContent('/api/repositories/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `GET /api/clone-roots` — registered clone roots, newest first. Each clone
   * root is a directory where the user's git clones live; the Repository tab
   * probes its direct children for clones on every refetch, surfacing clones
   * the user has not yet started a session in.
   */
  getCloneRoots(): Promise<CloneRootsResponse> {
    return this.request<CloneRootsResponse>('/api/clone-roots');
  }

  /**
   * `POST /api/clone-roots` — register a new clone root. `path` must be a
   * non-blank absolute path. The server trims a trailing slash. A duplicate
   * path is a `409` with code `clone_root_duplicate`, surfaced as
   * {@link ApiError} so the Settings dialog can show an inline hint.
   */
  createCloneRoot(body: CreateCloneRootRequest): Promise<CloneRoot> {
    return this.request<CloneRoot>('/api/clone-roots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `DELETE /api/clone-roots/{path_b64}` — unregister a clone root
   * (204). The registered path is URL-safe base64-encoded into the path
   * segment so its embedded `/` characters survive routing. Deleting an
   * unknown path is a no-op, so this is idempotent.
   */
  deleteCloneRoot(path: string): Promise<void> {
    return this.requestNoContent(`/api/clone-roots/${encodeBase64Url(path)}`, {
      method: 'DELETE',
    });
  }

  /**
   * `GET /api/version` — the Delta workspace version string for the navigator
   * footer. Pre-formatted server-side (`v0.2.1` or, on local builds,
   * `v0.2.1+dev.<sha>`), so the browser renders it verbatim.
   */
  getVersion(): Promise<VersionResponse> {
    return this.request<VersionResponse>('/api/version');
  }

  /**
   * `GET /api/latest-release` — a published release newer than the running
   * server, from its last background check of GitHub's releases. `newer` is
   * `null` whenever there is nothing to tell (not checked yet, up to date,
   * check turned off, or every check so far failed). Also says what the
   * footer may offer next to it and how its download is going.
   */
  getLatestRelease(): Promise<LatestReleaseResponse> {
    return this.request<LatestReleaseResponse>('/api/latest-release');
  }

  /**
   * `POST /api/latest-release/download` — start downloading the newer
   * release in the background (desktop release builds only), or join the
   * download already running, or report it ready. `409` with an `update_*`
   * code when the server refuses.
   */
  downloadLatestRelease(): Promise<UpdateDownload> {
    return this.request<UpdateDownload>('/api/latest-release/download', {
      method: 'POST',
    });
  }

  /**
   * `POST /api/latest-release/install` — start installing the ready download
   * of the newer release in the background (Linux desktop release builds
   * only; the system asks for an administrator's password), or join the
   * install already running, or report it installed. `409` with an
   * `update_*` code when the server refuses.
   */
  installLatestRelease(): Promise<UpdateInstall> {
    return this.request<UpdateInstall>('/api/latest-release/install', {
      method: 'POST',
    });
  }

  /**
   * `POST /api/latest-release/restart` — restart the desktop app into the
   * installed update (204); the page loses its server right after.
   * `409` `update_not_installed` when nothing is installed yet.
   */
  restartLatestRelease(): Promise<void> {
    return this.requestNoContent('/api/latest-release/restart', {
      method: 'POST',
    });
  }

  /**
   * `GET /api/storage` — where the running server keeps its files: the data
   * directory and every path derived from it, the worktree base, the
   * transcript root and the tmux socket name, with the database's and its
   * snapshots' sizes read at request time. Never carries a secret.
   */
  getStorage(): Promise<StorageResponse> {
    return this.request<StorageResponse>('/api/storage');
  }

  /**
   * `GET /api/storage/worktrees` — every directory under the worktree base,
   * with whether a listed session still works in it (`in_use`), the repository
   * git reports for it, and whether it has uncommitted or untracked changes
   * (`repo_root` and `dirty` are `null` when git no longer knows it).
   */
  getStorageWorktrees(): Promise<StorageWorktreesResponse> {
    return this.request<StorageWorktreesResponse>('/api/storage/worktrees');
  }

  /**
   * `DELETE /api/storage/worktrees` — remove one directory under the worktree
   * base that no listed session works in (204). Without `force` a dirty
   * worktree, or one git no longer knows, is refused with a `409` carrying
   * `worktree_dirty` / `worktree_not_registered`; with it, what is in the
   * directory is lost.
   */
  removeStorageWorktree(body: RemoveWorktreeRequest): Promise<void> {
    return this.requestNoContent('/api/storage/worktrees', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `DELETE /api/storage/snapshots` — delete one of the migration snapshots
   * `GET /api/storage` lists (204). Any other path is a `404`.
   */
  deleteSnapshot(body: DeleteSnapshotRequest): Promise<void> {
    return this.requestNoContent('/api/storage/snapshots', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `POST /api/storage/erase` — erase everything this Delta created on the
   * machine that holds no work, and stop the server. Answers with what was
   * removed and what was kept; `409 erase_in_progress` while an erase runs.
   */
  eraseEverything(): Promise<EraseResponse> {
    return this.request<EraseResponse>('/api/storage/erase', { method: 'POST' });
  }

  /**
   * `GET /api/sessions/prune` — the closed sessions
   * {@link pruneSessions} would remove now for the same criteria, without
   * removing anything. Open and still-starting sessions are never counted.
   * `statuses` omitted means both.
   */
  previewPruneSessions(
    criteria: PruneSessionsRequest,
  ): Promise<PrunePreviewResponse> {
    const query = [`older_than_days=${encodeURIComponent(criteria.older_than_days)}`];
    if (criteria.statuses !== undefined) {
      query.push(`statuses=${encodeURIComponent(criteria.statuses.join(','))}`);
    }
    return this.request<PrunePreviewResponse>(
      `/api/sessions/prune?${query.join('&')}`,
    );
  }

  /**
   * `POST /api/sessions/prune` — remove every closed session whose most recent
   * activity is at least `older_than_days` days old and that ended one of the
   * `statuses` ways, each as {@link deleteSession} removes one. Reports how
   * many were removed, the ones skipped and why, and the worktrees, branches
   * and trust entries the removed sessions kept on disk.
   */
  pruneSessions(body: PruneSessionsRequest): Promise<PruneSessionsResponse> {
    return this.request<PruneSessionsResponse>('/api/sessions/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `GET /api/providers` — per-provider launch availability for the new-session
   * selector. Each entry reports whether that provider's launch binary is
   * present on the server host (`available`), with a `detail` reason when it is
   * not. Always 200: a missing binary is reported in-band as `available: false`,
   * never as an error.
   */
  getProviders(): Promise<ProvidersResponse> {
    return this.request<ProvidersResponse>('/api/providers');
  }
}

/**
 * Encode `value` as URL-safe base64 (RFC 4648 §5), no padding. Used to wrap
 * the registered clone-root path in the DELETE path segment without `%2F`
 * escaping its embedded slashes. The implementation is small enough to inline
 * rather than pull in a dependency.
 */
function encodeBase64Url(value: string): string {
  // `btoa` only accepts Latin-1; encode the UTF-8 bytes first, then re-decode
  // each as a Latin-1 code point so `btoa` reads exactly the original bytes.
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
