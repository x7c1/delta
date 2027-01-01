//! The endpoint table: every route the server serves, declared once.
//!
//! Only the declarations live here — the form they take is the
//! `declare_endpoints!` macro next door.

use super::declare_endpoints::declare_endpoints;
use super::{Endpoint, EndpointSpec, Method};
use crate::board_api::{
    WireBoard, WireBoardChangesResponse, WireBoardListResponse, WireBoardOpsRequest,
    WireBoardOpsResponse, WireBoardResponse, WireCommentRequest, WireCreateBoardRequest,
    WireDiscussion, WireDiscussionsResponse, WireSessionCommentRequest, WireSessionDiscussion,
    WireSessionDiscussionsResponse, WireSessionStartDiscussionRequest, WireStartDiscussionRequest,
};
use crate::hooks::{
    MessageDisplayPayload, PermissionRequestPayload, PermissionRequestResponse, PostToolUsePayload,
    PreToolUsePayload, SessionEndPayload, SessionStartPayload, StatusLinePayload, StopPayload,
    UserPromptSubmitPayload, UserPromptSubmitResponse,
};
use crate::rest::{
    WireAuthCodeResponse, WireAuthExchangeRequest, WireAuthExchangeResponse, WireBoardLayout,
    WireCloneRepositoryRequest, WireCloneRoot, WireCloneRootsResponse,
    WireConfirmAgentSettingsRequest, WireCreateCloneRootRequest, WireCreateLaunchOptionRequest,
    WireCreatePromptTemplateRequest, WireCreateSendRequest, WireDeleteSnapshotRequest,
    WireEraseResponse, WireFailureReportRequest, WireGitBranchesResponse, WireGitRepoResponse,
    WireGithubRepositoriesResponse, WireGithubRepositoryLookupResponse, WireLatestReleaseResponse,
    WireLaunchOption, WireLaunchOptionsResponse, WireLaunchTrustRequest, WireLaunchTrustResponse,
    WireMessagesResponse, WireOpenCwdRequest, WireOpenPathRequest, WireOpenablePathResponse,
    WirePermissionDecisionRequest, WirePromptTemplate, WirePromptTemplatesResponse,
    WireProvidersResponse, WirePrunePreviewResponse, WirePruneSessionsRequest,
    WirePruneSessionsResponse, WirePullRequestsResponse, WireQuestionAnswerRequest,
    WireQuestionCancelRequest, WireRemoveDeltaCloneRequest, WireRemoveDeltaCloneResponse,
    WireRemoveSessionResponse, WireRemoveWorktreeRequest, WireRepositoriesResponse,
    WireSaveBoardLayoutRequest, WireSendResponse, WireSendsResponse, WireSessionsResponse,
    WireStorageDeltaCloneSizesResponse, WireStorageDeltaClonesResponse, WireStorageResponse,
    WireStorageWorktreesResponse, WireThreadsResponse, WireUpdateDownload, WireUpdateInstall,
    WireUpdateLaunchOptionRequest, WireUpdatePromptTemplateRequest, WireVersionResponse,
    WireWorkdirListResponse, WireWorkdirRecentResponse,
};
use crate::{WireCommsFrame, WireSessionEvent};

declare_endpoints! {
    /// Liveness probe. Answers `ok` as plain text, touching no state.
    Health: GET "/health";

    // Control plane: Claude Code HTTP hooks.

    /// Fires just before a prompt is processed. Delta matches it against the
    /// open-send FIFO to confirm a turn start, and answers with a body only
    /// when it has a locator quote to inject into that one prompt.
    HookUserPromptSubmit: POST "/hooks/user-prompt-submit",
        request = UserPromptSubmitPayload,
        response = UserPromptSubmitResponse;

    /// Fires when a response completes.
    HookStop: POST "/hooks/stop", request = StopPayload;

    /// Live assistant text streamed during generation, before the transcript is
    /// flushed. Buffered as a provisional preview and broadcast to the browser;
    /// deliberately passive, so it never mutates the TUI.
    HookMessageDisplay: POST "/hooks/message-display", request = MessageDisplayPayload;

    /// Fires for every tool call. Delta records the request (it carries the
    /// `tool_use_id` needed to resolve the notice later) and detects a subagent
    /// starting; the TUI decides allow/deny.
    HookPreToolUse: POST "/hooks/pre-tool-use", request = PreToolUsePayload;

    /// A tool call completed; used to close a subagent's running window.
    HookPostToolUse: POST "/hooks/post-tool-use", request = PostToolUsePayload;

    /// An interactive permission dialog appeared, so a human answer is
    /// genuinely pending. The response carries the browser's decision, or no
    /// body when none arrived before the deadline and the TUI prompt stands.
    HookPermissionRequest: POST "/hooks/permission-request",
        request = PermissionRequestPayload,
        response = PermissionRequestResponse;

    /// A session's TUI became ready (the launch-readiness signal): binds a
    /// fresh spawn on startup, releases the held first prompt on resume.
    HookSessionStart: POST "/hooks/session-start", request = SessionStartPayload;

    /// A session terminated; used to catch a spawn that died before binding.
    HookSessionEnd: POST "/hooks/session-end", request = SessionEndPayload;

    /// The latest Claude Code status-line snapshot (model / context-window
    /// usage / rate limits / cost), broadcast to the browser. None of this is
    /// in the transcript, so the snapshot is the only source for it. Not a
    /// hook: it is the `statusLine` command Delta injects into the session
    /// settings, which is why it posts the same way.
    HookStatusLine: POST "/hooks/status-line", request = StatusLinePayload;

    // Browser REST surface: queries and commands.

    /// Trades a one-time code for the per-run bearer token. The page is opened
    /// at a URL carrying a code in its fragment and posts it here on boot; a
    /// code is good for one exchange within ten minutes of being minted, and
    /// a used, expired or unknown one answers `401` with no token. The one
    /// `/api/*` route the bearer guard lets through, since the caller has no
    /// token yet; the Origin/Host guard still applies.
    ExchangeAuthCode: POST "/api/auth/exchange",
        request = WireAuthExchangeRequest,
        response = WireAuthExchangeResponse;

    /// Mints a one-time code for a URL that opens the app, for `delta-server
    /// open-url`. Takes no body; requires the bearer token like the rest of
    /// `/api/*`.
    MintAuthCode: POST "/api/auth/codes", response = WireAuthCodeResponse;

    /// The session list: open sessions in the order they were opened, oldest
    /// first, then closed ones
    /// most-recently-active first, paged by an opaque cursor.
    ListSessions: GET "/api/sessions", response = WireSessionsResponse;

    /// Opens a registered session's pane.
    OpenSession: POST "/api/sessions/{id}/open";

    /// Closes a session's pane, leaving its history intact.
    CloseSession: POST "/api/sessions/{id}/close";

    /// Confirms the agent settings a starting session's branch changes, for
    /// the commit the session showed, and goes on with its launch. Refused
    /// (`409`) when the session waits for no confirmation or for another
    /// commit.
    ConfirmAgentSettings: POST "/api/sessions/{id}/agent-settings/confirm",
        request = WireConfirmAgentSettingsRequest;

    /// Refuses the agent settings a starting session's branch changes: the
    /// session fails, keeping its sends. Refused (`409`) when the session
    /// waits for no confirmation.
    RefuseAgentSettings: POST "/api/sessions/{id}/agent-settings/refuse";

    /// Removes a closed session from Delta: its row and every row that hangs
    /// off it, then the git worktree and `delta-<id>` branch Delta created for
    /// it when they hold no work (a dirty worktree or an unmerged branch is
    /// kept), then Delta's own clone it worked from when no session uses it
    /// any more and it holds no work. Answers what was removed and kept. The
    /// agent's own transcript and state are never touched. Refused while the
    /// session is open or still starting.
    DeleteSession: DELETE "/api/sessions/{id}", response = WireRemoveSessionResponse;

    /// Previews the bulk session removal: the closed sessions
    /// `PruneSessions` would remove now for the criteria in the query
    /// (`older_than_days`, and `statuses` as a comma-separated list), without
    /// removing anything.
    PreviewPruneSessions: GET "/api/sessions/prune", response = WirePrunePreviewResponse;

    /// Removes, in bulk, every closed session whose most recent activity is
    /// at least `older_than_days` days old and that ended one of the
    /// `statuses` ways, each exactly as `DeleteSession` removes one — so a
    /// worktree holding work or an unmerged branch is kept and reported.
    /// Open and still-starting sessions are skipped, not failed on.
    PruneSessions: POST "/api/sessions/prune",
        request = WirePruneSessionsRequest,
        response = WirePruneSessionsResponse;

    /// Interrupts the session's in-flight turn.
    InterruptSession: POST "/api/sessions/{id}/interrupt";

    /// Stops a Claude session's in-flight turn: injects Escape into its pane
    /// and ends Delta's turn without waiting for an interrupt marker; refused
    /// unless the turn is in flight.
    StopTurn: POST "/api/sessions/{id}/stop-turn";

    /// The session's threads, in creation order (ascending `id`).
    ListThreads: GET "/api/sessions/{id}/threads", response = WireThreadsResponse;

    /// The session's sends, with the turn each one produced.
    ListSends: GET "/api/sessions/{id}/sends", response = WireSendsResponse;

    /// The boards in the session's working directory, read-only: the same
    /// listing as `ListBoards`, for the browser.
    ListSessionBoards: GET "/api/sessions/{id}/boards", response = WireBoardListResponse;

    /// The board at `?path=` in the session's working directory, read-only:
    /// the board as `GetBoard` returns it, with its revision also in the
    /// `ETag` header. A request whose `If-None-Match` holds the current
    /// revision is answered `304` with no body, so a pane revalidating an
    /// unchanged board reads nothing.
    GetSessionBoard: GET "/api/sessions/{id}/board", response = WireBoardResponse;

    /// Applies a batch of operations to the board at `?path=` in the
    /// session's working directory, as `ApplyBoardOps` does for an agent: a
    /// person's change, made in the browser. Answers the board, what each
    /// operation did and the revision written; nothing is written when any
    /// operation is refused.
    ApplySessionBoardOps: POST "/api/sessions/{id}/board/ops",
        request = WireBoardOpsRequest,
        response = WireBoardOpsResponse;

    /// Deletes the board file at `?path=` in the session's working directory,
    /// as `DeleteBoard` does for an agent: a person's delete, made in the
    /// browser. Answers `204`.
    DeleteSessionBoard: DELETE "/api/sessions/{id}/board";

    /// The discussions of the board at `?path=` in the session's working
    /// directory, as `ListDiscussions` lists them, each also saying
    /// whether it holds an agent's comment the person has not read.
    ListSessionDiscussions: GET "/api/sessions/{id}/board/discussions",
        response = WireSessionDiscussionsResponse;

    /// Starts a discussion on a node, edge, lane or group of the board at
    /// `?path=` with a person's first comment, as `StartDiscussion` does for
    /// the agent, from the conversation thread the body names (the main thread
    /// when it names none); answers the discussion and whether the agent was
    /// told of the comment.
    StartSessionDiscussion: POST "/api/sessions/{id}/board/discussions",
        request = WireSessionStartDiscussionRequest,
        response = WireSessionDiscussion;

    /// One discussion of the board at `?path=` with all its comments, as
    /// `GetDiscussion` answers it.
    GetSessionDiscussion: GET "/api/sessions/{id}/board/discussions/{discussion_id}",
        response = WireDiscussion;

    /// Adds a person's reply to the end of a discussion of the board at
    /// `?path=`, from the conversation thread the body names (the main thread
    /// when it names none); answers the discussion and whether the agent was
    /// told of the comment.
    ReplyToSessionDiscussion: POST "/api/sessions/{id}/board/discussions/{discussion_id}/comments",
        request = WireSessionCommentRequest,
        response = WireSessionDiscussion;

    /// Marks a discussion of the board at `?path=` read by the person up to its
    /// newest comment, and answers `204`.
    MarkSessionDiscussionRead: POST "/api/sessions/{id}/board/discussions/{discussion_id}/read";

    /// Resolves a discussion of the board at `?path=` for the person, hiding it
    /// from the agent's listing without deleting it; answers the discussion.
    /// The agent's board API has no such route.
    ResolveSessionDiscussion: POST "/api/sessions/{id}/board/discussions/{discussion_id}/resolve",
        response = WireDiscussion;

    /// Reopens a resolved discussion of the board at `?path=`; answers the
    /// discussion.
    ReopenSessionDiscussion: POST "/api/sessions/{id}/board/discussions/{discussion_id}/reopen",
        response = WireDiscussion;

    /// The layout the board pane last saved for the board with this id
    /// (the `id` in its file, not a path), so a reload draws the same
    /// picture. `404` when none is kept. Not tied to a session: every session
    /// showing the board shares it.
    GetBoardLayout: GET "/api/boards/{board_id}/layout", response = WireBoardLayout;

    /// Keeps the board pane's layout of the board with this id, replacing any
    /// kept before (the last write wins), and answers `204`. The layout is
    /// opaque to the server.
    SaveBoardLayout: PUT "/api/boards/{board_id}/layout",
        request = WireSaveBoardLayoutRequest;

    /// One thread's messages, oldest first.
    ListThreadMessages: GET "/api/threads/{id}/messages", response = WireMessagesResponse;

    /// Queues a prompt for a session.
    CreateSend: POST "/api/sends",
        request = WireCreateSendRequest,
        response = WireSendResponse;

    /// Whether a new worktree session needs the user's confirmation before
    /// Claude Code's trust is pre-accepted for its worktree: its repository is
    /// not trusted yet, or (for a remote start point) the branch changes agent
    /// configuration relative to the trusted `HEAD`, with the diff. For a
    /// `repository` in place of a `workdir`, only whether the repository is
    /// trusted, before Delta clones it. Creates nothing; a remote start point
    /// of a `workdir` is fetched first, as the launch would.
    CheckLaunchTrust: POST "/api/launch-trust",
        request = WireLaunchTrustRequest,
        response = WireLaunchTrustResponse;

    /// Cancels a still-queued send before it is dispatched into the pane.
    CancelSend: POST "/api/sends/{id}/cancel";

    /// Releases a held send — one recovered at boot from a dead process's
    /// dispatched state, or parked by the echo deadline — into the normal
    /// queued flow.
    ReleaseSend: POST "/api/sends/{id}/release";

    /// Answers a pending tool-permission request from the browser, waking the
    /// blocked `/hooks/permission-request` call.
    DecidePermission: POST "/api/permissions/{id}/decision",
        request = WirePermissionDecisionRequest;

    /// Answers a pending `AskUserQuestion` from the browser (keystroke
    /// injection into the session's TUI pane).
    AnswerQuestion: POST "/api/sessions/{id}/questions/{request_id}/answer",
        request = WireQuestionAnswerRequest;

    /// Cancels a pending `AskUserQuestion` from the browser (Escape injection
    /// into the session's TUI pane). The `request_id` rides in the body since a
    /// cancel carries no selection.
    CancelQuestion: POST "/api/sessions/{id}/questions/cancel",
        request = WireQuestionCancelRequest;

    /// Working-directory picker: browse one directory (read-only).
    ListWorkdir: GET "/api/workdir/list", response = WireWorkdirListResponse;

    /// Working-directory picker: the directories sessions were launched in,
    /// most recent first.
    RecentWorkdir: GET "/api/workdir/recent", response = WireWorkdirRecentResponse;

    /// Git detection for the worktree-at-start option (read-only): is the
    /// selected directory a git repo.
    WorkdirGit: GET "/api/workdir/git", response = WireGitRepoResponse;

    /// The remote branches a worktree can be based on.
    WorkdirGitBranches: GET "/api/workdir/git/branches", response = WireGitBranchesResponse;

    /// Opens a known cwd in an external tool (initially VS Code only). The
    /// registry lives in the interactor; the request takes an optional
    /// `handler` id for future disambiguation.
    OpenCwd: POST "/api/open-cwd", request = WireOpenCwdRequest;

    /// Whether a path a reply names can be opened (see [`OpenPath`]).
    OpenablePath: GET "/api/open-path", response = WireOpenablePathResponse;

    /// Opens a file or directory a reply names with the operating system's
    /// default application, unless opening could run it.
    OpenPath: POST "/api/open-path", request = WireOpenPathRequest;

    /// Registered repositories for the new-session Repository tab: every
    /// distinct repo Delta has launched a session under, with its known clones
    /// bundled by origin URL and ordered by recency.
    ListRepositories: GET "/api/repositories", response = WireRepositoriesResponse;

    /// Clones a repository the user has no local clone of into one of their
    /// registered clone roots, so a PR whose repository exists nowhere on this
    /// machine stops being a dead end. Answers `202` and runs the clone as a
    /// background job, which reports through the `repository_clone_completed` /
    /// `repository_clone_failed` events on `/ws`.
    CloneRepository: POST "/api/repositories/clone",
        request = WireCloneRepositoryRequest;

    /// The registered clone roots.
    ListCloneRoots: GET "/api/clone-roots", response = WireCloneRootsResponse;

    /// Registers a clone root: a directory where the user's git clones live,
    /// whose direct children every `/api/repositories` call probes for clones,
    /// surfacing ones the user has never launched a session in (the
    /// umbrella-session pattern).
    CreateCloneRoot: POST "/api/clone-roots",
        request = WireCreateCloneRootRequest,
        response = WireCloneRoot;

    /// Unregisters a clone root. The path is URL-safe base64 in the segment so
    /// its embedded `/` characters survive routing.
    DeleteCloneRoot: DELETE "/api/clone-roots/{path_b64}";

    /// Pull requests for the new-session PR tab (per lens): drives the PR
    /// search through the gh CLI gateway and tags each row with whether
    /// Delta has a local clone of the PR's repo.
    ListPullRequests: GET "/api/prs", response = WirePullRequestsResponse;

    /// The 30 most recently pushed GitHub repositories the account can see,
    /// for the new-session Repository tab, each tagged with whether Delta
    /// already has a clone of it.
    ListGithubRepositories: GET "/api/github/repositories",
        response = WireGithubRepositoriesResponse;

    /// The top 30 GitHub repositories whose name matches typed text, within the
    /// account's and its organizations' (or the named owner's), answered from a
    /// one-minute cache when repeated.
    SearchGithubRepositories: GET "/api/github/repositories/search",
        response = WireGithubRepositoriesResponse;

    /// One GitHub repository named by `owner/repo` or a GitHub URL, so a
    /// repository outside the account's scope can still be offered.
    LookupGithubRepository: GET "/api/github/repositories/lookup",
        response = WireGithubRepositoryLookupResponse;

    /// Provider availability for the new-session selector: whether each
    /// provider's launch binary is present on this host, so an un-installed
    /// provider is disabled with a reason instead of failing at spawn.
    ListProviders: GET "/api/providers", response = WireProvidersResponse;

    /// The launch-option registry: the custom CLI flags (or request fields) the
    /// user can select when starting a session.
    ListLaunchOptions: GET "/api/launch-options", response = WireLaunchOptionsResponse;

    /// Registers a launch option.
    CreateLaunchOption: POST "/api/launch-options",
        request = WireCreateLaunchOptionRequest,
        response = WireLaunchOption;

    /// Updates a launch option — today, its `default_enabled` flag.
    UpdateLaunchOption: PATCH "/api/launch-options/{id}",
        request = WireUpdateLaunchOptionRequest,
        response = WireLaunchOption;

    /// Deletes a launch option.
    DeleteLaunchOption: DELETE "/api/launch-options/{id}";

    /// The prompt-template registry: the named blocks of instruction text the
    /// user inserts into the composer instead of retyping them. Global, not
    /// provider-scoped — the text is prose, so it reads the same on every
    /// provider.
    ListPromptTemplates: GET "/api/prompt-templates",
        response = WirePromptTemplatesResponse;

    /// Registers a prompt template.
    CreatePromptTemplate: POST "/api/prompt-templates",
        request = WireCreatePromptTemplateRequest,
        response = WirePromptTemplate;

    /// Replaces a prompt template's content (`label` and `text`) in place.
    UpdatePromptTemplate: PATCH "/api/prompt-templates/{id}",
        request = WireUpdatePromptTemplateRequest,
        response = WirePromptTemplate;

    /// Deletes a prompt template.
    DeletePromptTemplate: DELETE "/api/prompt-templates/{id}";

    /// The Delta workspace version for the browser footer. Pre-formatted
    /// server-side (`v<version>` on a `release` build, `v<version>+dev.<sha>`
    /// on a `local` one), so the browser never has to know how to render
    /// `+dev.<sha>`.
    GetVersion: GET "/api/version", response = WireVersionResponse;

    /// A published release newer than the running server, from the last
    /// background check of GitHub's releases. `newer` is `null` when there is
    /// nothing to tell: not checked yet, up to date, the check turned off
    /// (`DELTA_RELEASE_FEED_URL` empty), or every check so far failed. Answers
    /// from memory; the request never reaches GitHub. Also says what the
    /// browser may offer next to it (`update`, `rebuild` or `none`, by who
    /// launched the server, where it was built, and whether the release has
    /// an asset this platform may download), how its download is going, and
    /// whether this app installs it itself and how that install is going.
    GetLatestRelease: GET "/api/latest-release", response = WireLatestReleaseResponse;

    /// Starts downloading this platform's asset of the newer release into the
    /// data directory's `updates/`, verified against its sha256 digest; the
    /// transfer runs in the background and `GetLatestRelease` reports it.
    /// Takes no body; answers the download's state. Refused with a `409` and
    /// a stable code unless this is a desktop app built by the release
    /// workflow and a newer release with this platform's asset is known.
    DownloadLatestRelease: POST "/api/latest-release/download",
        response = WireUpdateDownload;

    /// Starts installing the verified download of the newer release over the
    /// installed app, through Delta's update helper run as root by `pkexec`
    /// (the system asks for an administrator's password); the install runs in
    /// the background and `GetLatestRelease` reports it. Takes no body — the
    /// file and the version are the ready download's, never the request's;
    /// answers the install's state. Refused with a `409` and a stable code
    /// unless this is a desktop app built by the release workflow on Linux
    /// and a verified download of the newer release is ready.
    InstallLatestRelease: POST "/api/latest-release/install",
        response = WireUpdateInstall;

    /// Restarts the desktop app into the update it installed: the server
    /// answers, then stops, and the desktop shell starts the installed app
    /// again once this process has exited. Takes no body. Refused with a `409`
    /// (`update_not_installed`) unless an install has ended `installed`.
    RestartLatestRelease: POST "/api/latest-release/restart";

    /// Where this running Delta keeps its files — the data directory and every
    /// path derived from it, the worktree base, the transcript root, the tmux
    /// socket name — with the database's and its snapshots' sizes read at
    /// request time. Read-only, and never carries a secret.
    GetStorage: GET "/api/storage", response = WireStorageResponse;

    /// Every directory under the worktree base, with whether a listed session
    /// still works in it, the repository git reports for it, and whether it
    /// has uncommitted or untracked changes.
    ListOrphanWorktrees: GET "/api/storage/worktrees", response = WireStorageWorktreesResponse;

    /// Every clone under Delta's home, with why removing it now would keep it
    /// (a listed session uses it, a worktree is made from it, it holds work,
    /// or git cannot check), whether it holds files git ignores, and what
    /// erasing everything would do to it. Asks git, changes nothing; sizes
    /// come separately from `ListDeltaCloneSizes`.
    ListDeltaClones: GET "/api/storage/delta-clones", response = WireStorageDeltaClonesResponse;

    /// The size on disk of every clone under Delta's home. Separate from
    /// `ListDeltaClones` because it walks every file, so a large clone does
    /// not hold the list back. Changes nothing.
    ListDeltaCloneSizes: GET "/api/storage/delta-clones/sizes",
        response = WireStorageDeltaCloneSizesResponse;

    /// Removes one of the clones `ListDeltaClones` lists, named by its path
    /// as listed; any other path is refused with a `409`
    /// (`not_a_delta_clone`) and nothing is touched. Checks every condition
    /// again right before removing, and answers whether the clone went or
    /// why it stays; a removed clone's trust entry is forgotten.
    RemoveDeltaClone: DELETE "/api/storage/delta-clones",
        request = WireRemoveDeltaCloneRequest,
        response = WireRemoveDeltaCloneResponse;

    /// Removes one directory under the worktree base that no listed session
    /// works in. Refuses a dirty worktree, or one git no longer knows, unless
    /// `force` is set; then prunes the repository's worktree list and forgets
    /// Claude Code's trust entry for the path.
    RemoveOrphanWorktree: DELETE "/api/storage/worktrees", request = WireRemoveWorktreeRequest;

    /// Deletes one of the migration snapshots `GetStorage` lists; any other
    /// path is refused.
    DeleteSnapshot: DELETE "/api/storage/snapshots", request = WireDeleteSnapshotRequest;

    /// Erases everything this Delta created on the machine that holds no
    /// work: closes every session, stops its tmux server, removes the
    /// sessions with their clean worktrees and merged branches, removes the
    /// clean leftover worktrees, and then stops the server, which deletes its
    /// data directory. Takes no body; answers with what was removed and what
    /// was kept, and `409 erase_in_progress` while an erase is already
    /// running.
    EraseEverything: POST "/api/storage/erase", response = WireEraseResponse;

    /// Writes one line to the server's log about a failure in the page: an
    /// uncaught error, a crashed region, a rejected promise nobody handled.
    /// Every text is cut to a length and escaped, so a report is one line.
    /// Answers `204`.
    ReportFailure: POST "/api/failure-reports", request = WireFailureReportRequest;

    // Board API: an agent's boards, authenticated by a per-session board token
    // rather than the bearer token. `path` names a board relative to the
    // session's working directory.

    /// The `.board.json` files under the session's working directory, each
    /// with its id and title or why it cannot be read. Skips hidden
    /// directories, `node_modules` and `target`, follows no symbolic link, and
    /// stops after 10,000 directory entries; the boards Delta created there
    /// that the walk does not reach are added.
    ListBoards: GET "/board/boards", response = WireBoardListResponse;

    /// Creates an empty board with a minted id at a new path. Refused with a
    /// `409` when the file exists, a `400` when its directory does not.
    CreateBoard: POST "/board/boards",
        request = WireCreateBoardRequest,
        response = WireBoard;

    /// The board at `?path=`, with the revision of its file and how many
    /// operations a person made on it since the session last read its
    /// changes.
    GetBoard: GET "/board/board", response = WireBoardResponse;

    /// The operations a person made on the board at `?path=` since the
    /// session last read them (every author's with `?all=true`), oldest
    /// first; moves the session's cursor for the board to the newest one.
    GetBoardChanges: GET "/board/board/changes", response = WireBoardChangesResponse;

    /// Applies a batch of operations to the board at `?path=` atomically and
    /// writes it; answers the board, what each operation did and the revision
    /// written. Nothing is written when any operation is refused.
    ApplyBoardOps: POST "/board/board/ops",
        request = WireBoardOpsRequest,
        response = WireBoardOpsResponse;

    /// Deletes the board file at `?path=` and answers `204`. Only the file
    /// is removed: the discussions, layout and change log kept by the
    /// board's id stay, so restoring the file brings them back. `404` unless
    /// a regular file is there.
    DeleteBoard: DELETE "/board/board";

    /// The discussions on what the board at `?path=` has
    /// now, those awaiting the agent's reply first. A discussion whose target
    /// is not on the board is left out, not deleted.
    ListDiscussions: GET "/board/board/discussions", response = WireDiscussionsResponse;

    /// Starts a discussion on a node, edge, lane or group of the board at
    /// `?path=` with the agent's first comment; answers the discussion. A
    /// target the board does not have is refused.
    StartDiscussion: POST "/board/board/discussions",
        request = WireStartDiscussionRequest,
        response = WireDiscussion;

    /// One discussion of the board at `?path=` with all its comments, oldest
    /// first.
    GetDiscussion: GET "/board/board/discussions/{discussion_id}", response = WireDiscussion;

    /// Adds the agent's reply to the end of a discussion of the board at
    /// `?path=`; answers the discussion.
    ReplyToDiscussion: POST "/board/board/discussions/{discussion_id}/comments",
        request = WireCommentRequest,
        response = WireDiscussion;

    // Streams. Each upgrades to a WebSocket, so the declared response type is
    // the shape of one frame on the socket rather than a response body.

    /// The browser event stream: every session's events, multiplexed.
    SessionEventStream: GET "/ws", response = WireSessionEvent;

    /// The terminal bridge to a session's tmux pane. Carries raw terminal
    /// bytes, not JSON.
    PtyStream: GET "/pty";

    /// The comms-log stream: the JSON-RPC frames Delta exchanges with a
    /// headless provider, per session. The window a terminal-less session has
    /// instead of `/pty`.
    CommsStream: GET "/comms", response = WireCommsFrame;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::endpoint::route_label;
    use std::collections::BTreeSet;

    #[test]
    fn the_table_row_and_the_marker_agree() {
        // Both come from one declaration, so this pins the macro rather than
        // the list: a table row whose method or path disagreed with its marker
        // would mean the server mounts one route while readers are told
        // another.
        let create_send = ENDPOINTS
            .iter()
            .find(|spec| spec.path == CreateSend::PATH && spec.method == CreateSend::METHOD)
            .expect("CreateSend is in the table");
        assert_eq!(create_send.request, Some("WireCreateSendRequest"));
        assert_eq!(create_send.response, Some("WireSendResponse"));

        let pty = ENDPOINTS
            .iter()
            .find(|spec| spec.path == PtyStream::PATH)
            .expect("PtyStream is in the table");
        assert_eq!(pty.request, None, "a stream of raw bytes carries no JSON");
        assert_eq!(pty.response, None);
    }

    #[test]
    fn every_route_is_declared_once() {
        // A duplicate (method, path) would make the server's coverage check
        // pass while one of the two declarations is unreachable.
        let unique: BTreeSet<_> = ENDPOINTS
            .iter()
            .map(|spec| (spec.method, spec.path))
            .collect();
        assert_eq!(
            unique.len(),
            ENDPOINTS.len(),
            "the same method and path is declared twice",
        );
    }

    #[test]
    fn every_path_is_absolute() {
        for spec in ENDPOINTS {
            assert!(
                spec.path.starts_with('/'),
                "{} is not rooted",
                route_label(spec.method, spec.path),
            );
        }
    }
}
