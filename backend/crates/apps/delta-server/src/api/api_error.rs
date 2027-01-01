//! A use-case error rendered as an HTTP response.

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;

use delta_wire::rest::WireErrorBody;

/// Stable machine-readable code for a resume-impossible session, carried in the
/// error body so the frontend can distinguish it from a generic failure.
const RESUME_UNAVAILABLE_CODE: &str = "resume_unavailable";

/// Stable machine-readable code for a request aimed at a session whose launch
/// has not bound yet. Such a session is listed (and focusable) from the moment
/// its first send is accepted, so it is reachable while it is still starting.
/// Two requests are refused with it:
///
/// - A **branch** send — a plain send there is accepted as a `queued` row
///   rather than refused, so a branch send is the one send shape with nowhere
///   to go: the session has ingested no message to branch from. The browser
///   cannot compose one either, for the same reason (branching anchors on a
///   message), so no frontend path composes this refusal today; the code keeps
///   the case distinguishable for an API client, and for a browser that grows
///   the path later.
/// - A **removal** (`DELETE /api/sessions/{id}`) — the navigator offers it only
///   on a closed card, so this answers a stale one. Distinct from
///   [`SESSION_OPEN_CODE`], the other state a removal is refused in.
const SESSION_SPAWNING_CODE: &str = "session_spawning";

/// Stable machine-readable code for a removal aimed at a session that is
/// currently open. Distinct from [`SESSION_SPAWNING_CODE`] — the other state a
/// removal is refused in — because the two ask the user for different things:
/// close it first, versus wait for it to come up. The navigator offers `Remove`
/// only on a closed card, so a client only meets this from a stale one (another
/// tab reopened the session).
const SESSION_OPEN_CODE: &str = "session_open";

/// Stable machine-readable code for a send (or a held send's release) aimed at
/// a session open on a pane re-adopted after a restart whose agent can no
/// longer deliver hooks to this server. Nothing is typed: without the prompt's
/// echo the echo deadline would interrupt the running turn and type the prompt
/// twice. The composer refuses such a session itself and points at the
/// lost-contact notice, so a client meets this from a stale view; the way past
/// it is the notice's — use the terminal, or close the session and send again.
const SESSION_HOOKS_UNREACHABLE_CODE: &str = "session_hooks_unreachable";

/// Stable machine-readable code for a permission decision that can no longer
/// take effect (already decided, or its hook wait timed out and fell back to
/// the TUI prompt). The frontend switches the notice to guidance chosen by the
/// provider's `has_terminal` capability on this code.
const PERMISSION_NOT_PENDING_CODE: &str = "permission_not_pending";

/// Stable machine-readable code for a permission decision whose *value* the
/// session's provider cannot express — today a session-scoped allow against a
/// provider that does not declare the capability. Distinct from
/// [`PERMISSION_NOT_PENDING_CODE`] and a `400` rather than a `409`: the request
/// is still pending and a plain allow or deny would be honoured, so the frontend
/// keeps the decision buttons rather than switching to a fallback.
const PERMISSION_DECISION_UNSUPPORTED_CODE: &str = "permission_decision_unsupported";

/// Stable machine-readable code for an answer to a question that is no longer
/// pending (already answered, its turn ended, or no live pane). The frontend
/// switches the card to the answer-in-the-terminal fallback on this code.
const QUESTION_NOT_PENDING_CODE: &str = "question_not_pending";

/// Stable `code` for a `409` answering a question while a permission dialog
/// is pending in the same session: the question is still pending, so the
/// frontend keeps its controls for a retry instead of the terminal fallback.
const QUESTION_BLOCKED_BY_PERMISSION_CODE: &str = "question_blocked_by_permission";

/// Stable machine-readable code for a send that can no longer be cancelled (it
/// never existed, is already terminal, or its echo has already arrived). The
/// frontend drops its cancel control and reconciles its pending strip from the
/// next refetch on this code.
const SEND_NOT_CANCELLABLE_CODE: &str = "send_not_cancellable";

/// Stable machine-readable code for a send that is not awaiting a release (it
/// never existed, was never held, was already released, or has since been
/// cancelled). The frontend drops its Send control and reconciles its pending
/// strip from the next refetch on this code.
const SEND_NOT_RELEASABLE_CODE: &str = "send_not_releasable";

/// Stable machine-readable code for a turn stop Delta refused: the session
/// holds no in-flight turn of a live pane (it is idle, still awaiting a
/// dispatched send's echo, closed, or terminal-less). The frontend explains the
/// refusal and reconciles its strip from the next refetch on this code.
const TURN_NOT_STOPPABLE_CODE: &str = "turn_not_stoppable";

/// Stable machine-readable code for a clone root registered twice with the same
/// path. The Settings dialog shows an inline "already registered" hint instead
/// of a generic failure toast on this code.
const CLONE_ROOT_DUPLICATE_CODE: &str = "clone_root_duplicate";

/// Stable machine-readable code for a clone requested into a directory that is
/// not a registered clone root. The PR tab's inline clone panel shows the
/// message on the row that asked for the clone rather than as a toast; the code
/// is what keeps this refusal identifiable to a client that wants to word it
/// itself, instead of an anonymous `400`.
const CLONE_ROOT_NOT_REGISTERED_CODE: &str = "clone_root_not_registered";

/// Stable machine-readable code for a delete aimed at a launch option Delta
/// ships. The Settings list renders no delete control on such a row, so a
/// client only meets this from a stale list.
const LAUNCH_OPTION_BUILTIN_CODE: &str = "launch_option_builtin";

/// Stable machine-readable code for a session-start selection the provider's
/// adapter will not apply (a Delta-owned field, the same field twice, or two
/// selected Codex `config` rows that disagree about one setting). The message is
/// the only thing that says *which* selection is wrong — it names the offending
/// key, or every conflicting key path — so the frontend shows it verbatim on the
/// failed send rather than a generic "could not be sent", and the code is what
/// tells it this `400` carries such a message at all.
const LAUNCH_OPTION_REJECTED_CODE: &str = "launch_option_rejected";

/// Stable machine-readable code for a clone whose destination
/// (`<clone_root>/<repo_name>`) already exists. The clone panel shows the
/// message inline on the row; there is no fallback naming, so the way past it
/// is a different clone root, not a retry.
const CLONE_DEST_EXISTS_CODE: &str = "clone_dest_exists";

/// Stable machine-readable code for a `POST /api/open-cwd` request whose
/// `path` is not in the known-cwd allowlist. The frontend surfaces the
/// generic "opening failed" message on this code — the click site should
/// never send an unknown path, so this only fires against a hand-crafted
/// request that the user should not see.
const OPEN_CWD_PATH_NOT_ALLOWED_CODE: &str = "open_cwd_path_not_allowed";

/// Stable machine-readable code for an unknown `handler` id in
/// `POST /api/open-cwd`. Same UX as
/// [`OPEN_CWD_PATH_NOT_ALLOWED_CODE`] — it should never fire on the happy
/// path.
const OPEN_CWD_UNKNOWN_HANDLER_CODE: &str = "open_cwd_unknown_handler";

/// Stable machine-readable code for a `POST /api/open-path` whose path names
/// nothing, or something that opening could run.
const OPEN_PATH_NOT_OPENABLE_CODE: &str = "open_path_not_openable";

/// Stable machine-readable code for `code` (or a future handler's command)
/// missing on `PATH`. The frontend renders a specific "VS Code is not
/// installed" message on this code so the user has a clear next step
/// (install the shell `code` command) instead of a generic failure.
const OPEN_CWD_COMMAND_NOT_FOUND_CODE: &str = "open_cwd_command_not_found";

/// Stable machine-readable code for a spawn failure that is *not* a missing
/// binary (fork failure, permission denied, etc.). The frontend renders the
/// generic error message on this code.
const OPEN_CWD_SPAWN_FAILED_CODE: &str = "open_cwd_spawn_failed";

/// Stable machine-readable code for a Storage worktree removal aimed at a path
/// that is not a directory directly under the worktree base. The Storage list
/// only offers what it listed there, so a client meets this from a
/// hand-crafted request.
const WORKTREE_OUTSIDE_BASE_CODE: &str = "worktree_outside_base";

/// Stable machine-readable code for a Storage clone removal aimed at a path
/// that is not one of Delta's clones as the Storage list finds them. The list
/// only offers what it listed, so a client meets this from a hand-crafted
/// request, or from a stale list (the clone removed since).
const NOT_A_DELTA_CLONE_CODE: &str = "not_a_delta_clone";

/// Stable machine-readable code for a Storage worktree removal aimed at a
/// worktree a listed session still works in. The list offers no control on
/// such a row, so a client meets this from a stale list (a session started
/// there since).
const WORKTREE_IN_USE_CODE: &str = "worktree_in_use";

/// Stable machine-readable code for a Storage worktree removal without
/// `force` aimed at a worktree with uncommitted or untracked changes. The
/// way past it is the forced removal, which destroys those changes.
const WORKTREE_DIRTY_CODE: &str = "worktree_dirty";

/// Stable machine-readable code for a Storage worktree removal without
/// `force` aimed at a directory git no longer knows as a worktree. The way
/// past it is the forced removal, which deletes the directory tree.
const WORKTREE_NOT_REGISTERED_CODE: &str = "worktree_not_registered";

/// Stable machine-readable code for `POST /api/storage/erase` while an erase
/// is already running (or has finished and the server is stopping). Nothing
/// is done twice; the first request's response carries the report.
const ERASE_IN_PROGRESS_CODE: &str = "erase_in_progress";

/// Stable machine-readable code for `POST /api/latest-release/download` (and
/// `/install`) on a server the CLI launched: only the desktop app can be
/// replaced. The browser version offers no Update, so a client meets this
/// from a hand-crafted request.
const UPDATE_CLI_LAUNCHER_CODE: &str = "update_cli_launcher";

/// Stable machine-readable code for `POST /api/latest-release/download` (and
/// `/install`) in a desktop app built locally, which the release would roll
/// back. The footer shows the rebuild hint instead of Update there.
const UPDATE_LOCAL_BUILD_CODE: &str = "update_local_build";

/// Stable machine-readable code for `POST /api/latest-release/download` in a
/// desktop release build whose HTTPS client could not be set up.
const UPDATE_UNAVAILABLE_CODE: &str = "update_unavailable";

/// Stable machine-readable code for `POST /api/latest-release/download` while
/// no newer release is known (not checked yet, up to date, the check turned
/// off, or every check so far failed).
const UPDATE_NO_NEWER_RELEASE_CODE: &str = "update_no_newer_release";

/// Stable machine-readable code for `POST /api/latest-release/download` when
/// the newer release has nothing this platform may download: no asset is
/// published for the platform, the release lacks it, its URL is outside
/// Delta's own GitHub Releases, or it states no sha256 digest. The footer
/// offers no Update for such a release.
const UPDATE_UNSUPPORTED_CODE: &str = "update_unsupported";

/// Stable machine-readable code for `POST /api/latest-release/install` on a
/// platform where the app does not install updates itself (anything but
/// Linux, for now). `installs` is `false` there, so the footer offers no
/// Install.
const UPDATE_INSTALL_UNSUPPORTED_CODE: &str = "update_install_unsupported";

/// Stable machine-readable code for `POST /api/latest-release/install` while
/// no verified download of the newer release is ready: none was asked for,
/// it is still running, it failed, or it is of another release.
const UPDATE_NOT_READY_CODE: &str = "update_not_ready";

/// Stable machine-readable code for `POST /api/latest-release/restart` while
/// no install has ended `installed`.
const UPDATE_NOT_INSTALLED_CODE: &str = "update_not_installed";

/// Stable machine-readable code for a resume (`POST /api/sessions/{id}/open`)
/// of a closed session whose directory is gone and cannot be rebuilt as a
/// worktree, because the session does not identify a branch to check out
/// there. Nothing was created; the message names the directory and the
/// reason, and the frontend shows it as it does any other open failure.
const WORKTREE_UNRECOVERABLE_CODE: &str = "worktree_unrecoverable";

/// Stable machine-readable code for a new session started from a repository
/// (`POST /api/sends` with `repository`) that has no default branch: it has no
/// commit, so no worktree can be cut from it. Nothing was created or cloned.
const REPOSITORY_HAS_NO_DEFAULT_BRANCH_CODE: &str = "repository_has_no_default_branch";

/// Stable machine-readable code for a repository looked up on GitHub that
/// GitHub does not show this account (it does not exist, or the account cannot
/// see it). The Repository tab says so and suggests checking `gh`'s access.
const GITHUB_REPOSITORY_NOT_FOUND_CODE: &str = "github_repository_not_found";

/// Stable machine-readable code for a new session started from a repository
/// Claude Code does not trust yet, sent without the user's confirmation of it.
/// Nothing is created or cloned; the page asks the user (`POST
/// /api/launch-trust` reports the repository untrusted) and sends again with
/// `repository_trust_confirmed`.
const REPOSITORY_NEEDS_TRUST_CODE: &str = "repository_needs_trust";

/// Stable machine-readable code for a confirmation or refusal of a branch's
/// agent settings aimed at a session that is not waiting for one (it never
/// was, or its launch went on or ended meanwhile), or a confirmation naming
/// another commit than the one shown. The page refetches the session list,
/// which says what the session waits for now.
const AGENT_SETTINGS_NOT_AWAITED_CODE: &str = "agent_settings_not_awaited";

/// An error rendered as an HTTP response.
///
/// This is the single place that maps failures onto status codes, keeping the
/// handlers free of ad-hoc error handling. It carries either a use-case
/// [`delta_usecase::Error`] or a request-shape rejection the schema alone cannot
/// express (a `400`).
pub(crate) enum ApiError {
    /// A failure raised while executing a use case.
    UseCase(delta_usecase::Error),
    /// A malformed request rejected before any use case runs (`400`).
    BadRequest(String),
    /// A request targeting a resource that does not exist (`404`), where the
    /// use case reports absence as `None` rather than an [`delta_usecase::Error`].
    NotFound(String),
    /// A failure outside any use case — a file the server itself manages
    /// could not be changed (`500`).
    Internal(String),
    /// An erase was asked for while one is already running (`409`).
    EraseInProgress,
    /// An update download, install or restart the server refuses (`409`).
    UpdateRefused(delta_usecase::UpdateRefusal),
}

impl From<delta_usecase::Error> for ApiError {
    fn from(err: delta_usecase::Error) -> Self {
        ApiError::UseCase(err)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        use delta_usecase::Error;
        let (status, message, code) = match self {
            ApiError::BadRequest(message) => (StatusCode::BAD_REQUEST, message, None),
            ApiError::NotFound(message) => (StatusCode::NOT_FOUND, message, None),
            ApiError::Internal(message) => (StatusCode::INTERNAL_SERVER_ERROR, message, None),
            ApiError::EraseInProgress => (
                StatusCode::CONFLICT,
                "an erase is already in progress".to_owned(),
                Some(ERASE_IN_PROGRESS_CODE),
            ),
            // Each a conflict with what this server is or knows, not a
            // malformed request: the same request succeeds from a desktop
            // release build once a newer release with this platform's asset
            // is known (and, for an install or a restart, downloaded or
            // installed).
            ApiError::UpdateRefused(refusal) => {
                use delta_usecase::UpdateRefusal;
                let code = match &refusal {
                    UpdateRefusal::CliLauncher => UPDATE_CLI_LAUNCHER_CODE,
                    UpdateRefusal::LocalBuild => UPDATE_LOCAL_BUILD_CODE,
                    UpdateRefusal::NoDownloader => UPDATE_UNAVAILABLE_CODE,
                    UpdateRefusal::NoNewerRelease => UPDATE_NO_NEWER_RELEASE_CODE,
                    UpdateRefusal::UnsupportedPlatform { .. }
                    | UpdateRefusal::MissingAsset { .. }
                    | UpdateRefusal::NoDigest { .. }
                    | UpdateRefusal::NoSignature { .. }
                    | UpdateRefusal::UntrustedUrl(_) => UPDATE_UNSUPPORTED_CODE,
                    UpdateRefusal::InstallUnsupported { .. } => UPDATE_INSTALL_UNSUPPORTED_CODE,
                    UpdateRefusal::NotReady => UPDATE_NOT_READY_CODE,
                    UpdateRefusal::NotInstalled => UPDATE_NOT_INSTALLED_CODE,
                };
                (StatusCode::CONFLICT, refusal.to_string(), Some(code))
            }
            ApiError::UseCase(err) => {
                let (status, code) = match &err {
                    // No session yet means nothing to act on for the caller.
                    Error::NoSession => (StatusCode::NOT_FOUND, None),
                    Error::ThreadNotFound(_) | Error::SessionNotFound(_) => {
                        (StatusCode::NOT_FOUND, None)
                    }
                    // The session exists but its transcript is gone, so resume is
                    // impossible. This is a conflict with current state, not a
                    // server fault: report `409` with a stable code so the
                    // frontend can keep the session closed and show a specific
                    // "cannot be resumed" message instead of a generic failure.
                    Error::ResumeUnavailable(_) => {
                        (StatusCode::CONFLICT, Some(RESUME_UNAVAILABLE_CODE))
                    }
                    // The session exists but its launch has not bound yet, so
                    // it has no message to branch from: a conflict with current
                    // state (the same branch send succeeds once the launch
                    // registers), reported with a stable code so a client can
                    // tell it apart from a generic failure.
                    Error::SessionSpawning(_) => {
                        (StatusCode::CONFLICT, Some(SESSION_SPAWNING_CODE))
                    }
                    // A removal aimed at a session that is still open. A 409,
                    // not a 400: the id is fine and the same call succeeds once
                    // the session is closed — it is the target's state that
                    // forbids the delete, the line `LaunchOptionIsBuiltin`
                    // already draws.
                    Error::SessionOpen(_) => (StatusCode::CONFLICT, Some(SESSION_OPEN_CODE)),
                    // A send into a session whose agent's hooks no longer
                    // reach this server. A 409: the request is fine and the
                    // same send succeeds once the session has been closed (the
                    // next send then resumes it) — it is the session's current
                    // state that forbids typing into it.
                    Error::SessionHooksUnreachable(_) => {
                        (StatusCode::CONFLICT, Some(SESSION_HOOKS_UNREACHABLE_CODE))
                    }
                    // The permission request exists (or existed) but no browser
                    // decision can reach it anymore: a conflict with current
                    // state, with a stable code so the frontend swaps the
                    // Allow/Deny buttons for guidance chosen by the provider's
                    // `has_terminal` capability.
                    Error::PermissionNotPending(_) => {
                        (StatusCode::CONFLICT, Some(PERMISSION_NOT_PENDING_CODE))
                    }
                    // The request is still pending; it is the decision *value*
                    // this session's provider has no meaning for (a
                    // session-scoped allow where the capability is not
                    // declared). A malformed request, not a state conflict, so
                    // `400` — and nothing was mutated, so the same request is
                    // still answerable with a decision the provider does have.
                    Error::PermissionDecisionUnsupported(_) => (
                        StatusCode::BAD_REQUEST,
                        Some(PERMISSION_DECISION_UNSUPPORTED_CODE),
                    ),
                    // The question exists (or existed) but cannot be answered
                    // from the UI anymore: a conflict with current state, with a
                    // stable code so the frontend keeps the terminal fallback.
                    Error::QuestionNotPending(_) => {
                        (StatusCode::CONFLICT, Some(QUESTION_NOT_PENDING_CODE))
                    }
                    // The question is still pending, but a permission dialog
                    // sits over it in the TUI: a conflict with current state
                    // that a retry after the permission is answered resolves.
                    Error::QuestionBlockedByPermission(_) => (
                        StatusCode::CONFLICT,
                        Some(QUESTION_BLOCKED_BY_PERMISSION_CODE),
                    ),
                    // The send is unknown, already terminal, or its echo has
                    // already arrived, so a cancel can no longer take effect: a
                    // conflict with current state, with a stable code so the
                    // frontend drops the cancel control and reconciles from the
                    // next refetch.
                    Error::SendNotCancellable(_) => {
                        (StatusCode::CONFLICT, Some(SEND_NOT_CANCELLABLE_CODE))
                    }
                    // The send is not a still-queued held row, so a release
                    // can no longer take effect: a conflict with current
                    // state, with a stable code so the frontend drops the
                    // Send control and reconciles from the next refetch.
                    Error::SendNotReleasable(_) => {
                        (StatusCode::CONFLICT, Some(SEND_NOT_RELEASABLE_CODE))
                    }
                    // The session holds no in-flight turn a stop may end: a
                    // conflict with its current state, with a stable code so
                    // the frontend explains the refusal and refetches.
                    Error::TurnNotStoppable { .. } => {
                        (StatusCode::CONFLICT, Some(TURN_NOT_STOPPABLE_CODE))
                    }
                    // A clone root registered twice: a conflict with current
                    // state, with a stable code so the Settings dialog shows an
                    // inline hint instead of a generic failure toast.
                    Error::CloneRootDuplicate(_) => {
                        (StatusCode::CONFLICT, Some(CLONE_ROOT_DUPLICATE_CODE))
                    }
                    // A clone aimed somewhere the user never registered as a
                    // home for clones. The caller can fix it (register the root,
                    // or pick a registered one), so `400` with a stable code so
                    // the clone panel can say which of the two it is.
                    Error::CloneRootNotRegistered(_) => (
                        StatusCode::BAD_REQUEST,
                        Some(CLONE_ROOT_NOT_REGISTERED_CODE),
                    ),
                    // Something already occupies the one path this clone could
                    // land on: a conflict with the state of the filesystem, not
                    // a malformed request, so `409` — with a stable code so the
                    // row shows the specific reason instead of a generic error.
                    Error::CloneDestinationExists(_) => {
                        (StatusCode::CONFLICT, Some(CLONE_DEST_EXISTS_CODE))
                    }
                    // An owner/name that cannot be one path component, or text
                    // given to the GitHub repository lookup that names no
                    // repository. The PR rows never produce one (they come from
                    // gh's own rows), and the Repository tab shows any failed
                    // lookup alike: `400` with no code, since no UI branches on
                    // it.
                    Error::InvalidRepositoryRef(_) => (StatusCode::BAD_REQUEST, None),
                    // Something that is not a git workspace occupies the path
                    // Delta's own clone of a repository takes: a conflict with
                    // the state of the filesystem, as for a clone destination.
                    // A new session started from that repository meets it; no
                    // UI branches on it yet, so no code.
                    Error::DeltaCloneNotAGitWorkspace(_) => (StatusCode::CONFLICT, None),
                    // A repository GitHub does not show this account: nothing
                    // to find, with a code so the page tells it from a failure.
                    Error::GithubRepositoryNotFound(_) => (
                        StatusCode::NOT_FOUND,
                        Some(GITHUB_REPOSITORY_NOT_FOUND_CODE),
                    ),
                    // A repository with no commit gives no worktree: a conflict
                    // with the state of the repository, refused before anything
                    // is created, with a stable code so the page can say so.
                    Error::RepositoryHasNoDefaultBranch(_) => (
                        StatusCode::CONFLICT,
                        Some(REPOSITORY_HAS_NO_DEFAULT_BRANCH_CODE),
                    ),
                    // A repository the user has not trusted yet, sent without
                    // their confirmation: a conflict with the state of Claude
                    // Code's trust, refused before anything is created, with a
                    // stable code so the page asks and sends again.
                    Error::RepositoryNeedsTrust(_) => {
                        (StatusCode::CONFLICT, Some(REPOSITORY_NEEDS_TRUST_CODE))
                    }
                    // A confirmation or refusal the session's state no longer
                    // takes: a conflict, with a stable code so the page
                    // refetches what the session waits for now.
                    Error::AgentSettingsNotAwaited(_) => {
                        (StatusCode::CONFLICT, Some(AGENT_SETTINGS_NOT_AWAITED_CODE))
                    }
                    // A remote branch/ref name git could parse as a flag (leading
                    // `-`) or carrying whitespace/control chars. The picker never
                    // produces one (names come from git's own branch listing), so
                    // this only fires against a hand-crafted request: `400` with
                    // no code, since no UI branches on it.
                    Error::InvalidBranchName(_) => (StatusCode::BAD_REQUEST, None),
                    // The browser's selection could not be turned into a key
                    // sequence (malformed, or an unsupported sub-case): the
                    // caller sent a bad answer, so `400`.
                    Error::InvalidQuestionAnswer(_) => (StatusCode::BAD_REQUEST, None),
                    // A user-selected directory that does not exist or is not a
                    // directory is a client error: the caller named a bad path.
                    Error::InvalidWorkdir(_) => (StatusCode::BAD_REQUEST, None),
                    // A hook named a transcript path outside the allowed root (or
                    // not a `.jsonl`): the request shape is invalid, so `400`. No
                    // stable code — no browser path branches on it; a genuine
                    // Claude Code callback never produces one.
                    Error::InvalidTranscriptPath(_) => (StatusCode::BAD_REQUEST, None),
                    // The path exists but the server cannot read it: distinct
                    // from "bad path", so report `403` rather than `400`.
                    Error::WorkdirPermission(_) => (StatusCode::FORBIDDEN, None),
                    // A worktree was requested for a directory that is not a git
                    // repo: the caller's request shape is invalid, so `400`.
                    Error::WorktreeNotAGitRepo(_) => (StatusCode::BAD_REQUEST, None),
                    // A path the server has never shown the browser is a
                    // client error (the click site never sends one), but it is
                    // surfaced with a stable code so the browser can
                    // distinguish it from a generic 400.
                    Error::OpenCwdPathNotAllowed(_) => (
                        StatusCode::BAD_REQUEST,
                        Some(OPEN_CWD_PATH_NOT_ALLOWED_CODE),
                    ),
                    // An unknown handler id is also a client-side bug:
                    // the initial impl only registers `vscode`.
                    Error::OpenCwdUnknownHandler(_) => {
                        (StatusCode::BAD_REQUEST, Some(OPEN_CWD_UNKNOWN_HANDLER_CODE))
                    }
                    // The file went away, or became something that opening
                    // could run, after the browser asked about it.
                    Error::PathNotOpenable(_) => {
                        (StatusCode::BAD_REQUEST, Some(OPEN_PATH_NOT_OPENABLE_CODE))
                    }
                    // The external tool is not installed: a configuration issue
                    // on the user's machine (fix: install VS Code's shell
                    // `code` command). 500 + a stable code so the browser
                    // shows the specific "not installed" message.
                    Error::ExternalOpenerCommandNotFound(_) => (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Some(OPEN_CWD_COMMAND_NOT_FOUND_CODE),
                    ),
                    // Any other spawn failure (fork, permission denied):
                    // 500 with a stable code so the browser can pick a
                    // less specific message.
                    Error::ExternalOpenerSpawnFailed(_) => (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Some(OPEN_CWD_SPAWN_FAILED_CODE),
                    ),
                    // A template with a blank label or blank body: the caller
                    // can fix it, so 400 with the message naming the offending
                    // field.
                    Error::InvalidPromptTemplate(_) => (StatusCode::BAD_REQUEST, None),
                    // A board layout the server does not keep (a blank or
                    // long engine, a layout that is not an object or is over
                    // the limit): 400 with the message naming which.
                    Error::InvalidBoardLayout(_) => (StatusCode::BAD_REQUEST, None),
                    // A selected launch option the provider's adapter will not
                    // apply (a Delta-owned field, the same field twice, or two
                    // selected Codex `config` rows disagreeing about one
                    // setting): the caller can fix it, so 400 with the
                    // adapter's message naming the offending key path(s), and a
                    // stable code so the frontend knows to show that message
                    // instead of its generic failure copy.
                    Error::LaunchOptionRejected(_) => {
                        (StatusCode::BAD_REQUEST, Some(LAUNCH_OPTION_REJECTED_CODE))
                    }
                    // A delete aimed at a launch option Delta ships. A 409,
                    // not a 400: the id is fine and the same call against a
                    // user row is honoured — it is the target's state that
                    // forbids the delete.
                    Error::LaunchOptionIsBuiltin(_) => {
                        (StatusCode::CONFLICT, Some(LAUNCH_OPTION_BUILTIN_CODE))
                    }
                    // A Storage worktree removal the target's state forbids:
                    // outside the base, still worked in by a session, or —
                    // without `force` — holding work or unknown to git. Each a
                    // 409 with its own code, since each asks the user for a
                    // different thing (nothing, remove the session, confirm
                    // the loss).
                    Error::WorktreeOutsideBase(_) => {
                        (StatusCode::CONFLICT, Some(WORKTREE_OUTSIDE_BASE_CODE))
                    }
                    Error::WorktreeInUse(_) => (StatusCode::CONFLICT, Some(WORKTREE_IN_USE_CODE)),
                    Error::WorktreeDirty(_) => (StatusCode::CONFLICT, Some(WORKTREE_DIRTY_CODE)),
                    Error::WorktreeNotRegistered(_) => {
                        (StatusCode::CONFLICT, Some(WORKTREE_NOT_REGISTERED_CODE))
                    }
                    // A Storage clone removal naming a path the list does not
                    // hold: nothing was touched, and nothing the user can do
                    // makes the same path removable.
                    Error::NotADeltaClone(_) => {
                        (StatusCode::CONFLICT, Some(NOT_A_DELTA_CLONE_CODE))
                    }
                    // A launch directory that is gone. From a new launch it
                    // reaches the browser as a `spawn_failed` event (like the
                    // launch preparation failures below), but a resume
                    // (`POST /api/sessions/{id}/open`) of a session whose cwd was
                    // removed returns it as this response body, with the
                    // message naming the missing directory.
                    Error::LaunchDirMissing(_) => (StatusCode::INTERNAL_SERVER_ERROR, None),
                    // A resume of a session whose directory is gone and that
                    // names no branch to rebuild it from, or whose directory
                    // lies inside its repository's checkout: a conflict with
                    // the state of the session and its repository, not a
                    // server fault, so `409` with a stable code. Nothing was
                    // created.
                    Error::WorktreeUnrecoverable { .. } => {
                        (StatusCode::CONFLICT, Some(WORKTREE_UNRECOVERABLE_CODE))
                    }
                    // Everything else is an internal failure. The launch
                    // preparation failures only land here defensively: they
                    // happen long after the send was accepted, so they reach
                    // the browser as a `spawn_failed` event, never as a
                    // response body. A transcript failure is one whatever its
                    // kind — a refused transcript included: the hook or
                    // request was fine, the server could not read the file.
                    Error::Tmux(_)
                    | Error::Agent(_)
                    | Error::Git(_)
                    | Error::LaunchPreparationTimedOut(_)
                    | Error::WorktreeLandedElsewhere { .. }
                    | Error::LaunchNeedsConfirmation { .. }
                    | Error::Gh(_)
                    | Error::Transcript(_)
                    | Error::Store(_)
                    | Error::Workspace(_)
                    | Error::BoardCredential { .. }
                    | Error::Internal(_) => (StatusCode::INTERNAL_SERVER_ERROR, None),
                };
                // The whole cause chain: an error whose kind is kept as a
                // value (a transcript read's I/O failure, say) names only its
                // own level and leaves the cause to its `source`.
                (status, delta_usecase::with_causes(&err), code)
            }
        };
        if status.is_server_error() {
            tracing::error!(error = %message, "api handler failed");
        }
        (
            status,
            Json(WireErrorBody {
                error: message,
                code: code.map(str::to_owned),
            }),
        )
            .into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    /// Render an error through the response mapping and read back the status
    /// plus the body's stable `code`, which is the contract a client branches
    /// on (see `docs/guides/api/sends.md`).
    async fn rendered(err: delta_usecase::Error) -> (StatusCode, Option<String>) {
        let response = ApiError::from(err).into_response();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let code = body
            .get("code")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        (status, code)
    }

    /// A transcript failure is a `500` whose message carries the failure's
    /// cause, which the use-case error keeps as its `source` rather than in
    /// its own text.
    #[tokio::test]
    async fn a_transcript_io_failure_renders_its_cause() {
        let err = delta_usecase::Error::Transcript(delta_usecase::TranscriptError::Io {
            path: "/p/t.jsonl".into(),
            source: std::io::Error::from(std::io::ErrorKind::PermissionDenied),
        });
        let response = ApiError::from(err).into_response();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let message = body["error"].as_str().unwrap();
        assert!(
            message.contains("/p/t.jsonl") && message.contains("permission denied"),
            "the message names the path and the cause, got {message:?}"
        );
        assert!(body.get("code").is_none(), "no stable code, got {body}");
    }

    /// A branch send to a session whose launch has not bound yet is a conflict
    /// with current state, not a server fault: `409` with the stable
    /// `session_spawning` code, which keeps it distinguishable from the other
    /// send-time conflict. (A plain send there is queued, never refused.)
    #[tokio::test]
    async fn a_still_spawning_session_renders_a_conflict_with_its_code() {
        let (status, code) = rendered(delta_usecase::Error::SessionSpawning("sess-1".into())).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(code.as_deref(), Some("session_spawning"));

        // Distinct from the other send-time conflict, so a client can tell
        // "still starting" (retry once it registers) from "cannot be resumed".
        let (status, resume_code) =
            rendered(delta_usecase::Error::ResumeUnavailable("sess-2".into())).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(resume_code.as_deref(), Some("resume_unavailable"));
    }

    /// An untrusted repository sent without confirmation, and a confirmation
    /// of a branch's agent settings the session no longer takes, are
    /// conflicts with their own codes, so the page knows to ask the user, or
    /// to refetch what the session waits for.
    #[tokio::test]
    async fn the_trust_conflicts_render_with_their_codes() {
        let (status, code) = rendered(delta_usecase::Error::RepositoryNeedsTrust(
            "x7c1/delta".into(),
        ))
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(code.as_deref(), Some("repository_needs_trust"));

        let (status, code) = rendered(delta_usecase::Error::AgentSettingsNotAwaited(
            "nothing awaited".into(),
        ))
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(code.as_deref(), Some("agent_settings_not_awaited"));
    }

    /// A removal aimed at an open session is a conflict with current state:
    /// `409` with its own stable `session_open` code, kept apart from
    /// `session_spawning` so a client can tell "close it first" from "wait for
    /// it to come up".
    #[tokio::test]
    async fn an_open_session_renders_a_conflict_with_its_own_code() {
        let (status, code) = rendered(delta_usecase::Error::SessionOpen("sess-1".into())).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(code.as_deref(), Some("session_open"));
    }

    /// A send into a session whose hooks no longer reach this server is a
    /// conflict with current state: `409` with its own stable
    /// `session_hooks_unreachable` code, so a client can point at the
    /// lost-contact notice instead of offering a plain retry.
    #[tokio::test]
    async fn a_session_with_unreachable_hooks_renders_a_conflict_with_its_own_code() {
        let (status, code) = rendered(delta_usecase::Error::SessionHooksUnreachable(
            "sess-1".into(),
        ))
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(code.as_deref(), Some("session_hooks_unreachable"));
    }

    /// Each Storage worktree refusal is a conflict with its own code, since
    /// each asks the user for something different.
    #[tokio::test]
    async fn the_worktree_refusals_render_conflicts_with_their_own_codes() {
        use delta_usecase::Error;
        for (err, expected) in [
            (
                Error::WorktreeOutsideBase("/x".into()),
                "worktree_outside_base",
            ),
            (Error::WorktreeInUse("/w/a".into()), "worktree_in_use"),
            (Error::WorktreeDirty("/w/a".into()), "worktree_dirty"),
            (
                Error::WorktreeNotRegistered("/w/a".into()),
                "worktree_not_registered",
            ),
            (Error::NotADeltaClone("/x".into()), "not_a_delta_clone"),
        ] {
            let (status, code) = rendered(err).await;
            assert_eq!(status, StatusCode::CONFLICT);
            assert_eq!(code.as_deref(), Some(expected));
        }
    }

    /// A resume whose vanished worktree cannot be rebuilt is a conflict with
    /// its own stable `worktree_unrecoverable` code, and the message names the
    /// directory and the reason.
    #[tokio::test]
    async fn an_unrecoverable_worktree_renders_a_conflict_with_its_own_code() {
        let err = delta_usecase::Error::WorktreeUnrecoverable {
            dir: "/w/gone".into(),
            reason: "the session recorded no branch at launch".into(),
        };
        let response = ApiError::from(err).into_response();
        assert_eq!(response.status(), StatusCode::CONFLICT);
        let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["code"].as_str(), Some("worktree_unrecoverable"));
        let message = body["error"].as_str().unwrap();
        assert!(
            message.contains("/w/gone") && message.contains("no branch at launch"),
            "the message names the directory and the reason, got {message:?}"
        );
    }

    /// A repository GitHub does not show this account is a not-found with its
    /// own stable `github_repository_not_found` code.
    #[tokio::test]
    async fn a_repository_github_does_not_show_renders_a_not_found_with_its_own_code() {
        let (status, code) = rendered(delta_usecase::Error::GithubRepositoryNotFound(
            "x7c1/missing".into(),
        ))
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(code.as_deref(), Some("github_repository_not_found"));
    }

    /// A new session started from a repository with no commit is a conflict
    /// with its own stable `repository_has_no_default_branch` code.
    #[tokio::test]
    async fn a_repository_with_no_default_branch_renders_a_conflict_with_its_own_code() {
        let (status, code) = rendered(delta_usecase::Error::RepositoryHasNoDefaultBranch(
            "x7c1/empty".into(),
        ))
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(code.as_deref(), Some("repository_has_no_default_branch"));
    }
}
