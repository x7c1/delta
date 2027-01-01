//! Use-case-level errors.
//!
//! Each capability trait reports failures through this single error type. The
//! gateway crates define their own errors and convert into [`enum@Error`] when they
//! cross the trait boundary, keeping the dependency direction intact.

use thiserror::Error;

use crate::ports::TranscriptError;
use crate::turn_stop_refusal::TurnStopRefusal;

/// Errors raised while executing a use case.
#[derive(Debug, Error)]
pub enum Error {
    /// The session has not been registered yet (no `UserPromptSubmit` seen).
    #[error("no session registered")]
    NoSession,

    /// A referenced session does not exist in the store.
    #[error("session not found: {0}")]
    SessionNotFound(String),

    /// A referenced thread does not exist.
    #[error("thread not found: {0}")]
    ThreadNotFound(i64),

    /// A closed session cannot be resumed because its local transcript file is
    /// gone, so `claude --resume <id>` would have nothing to replay. The session
    /// is left closed rather than spawning a doomed pane.
    #[error("session cannot be resumed (transcript missing): {0}")]
    ResumeUnavailable(String),

    /// An operation that needs a settled session targeted one whose launch has
    /// not bound yet: the row exists (it is listed as `spawning` from the moment
    /// its first send was accepted) but nothing is bound to it. Two callers
    /// raise it, and the answer to both is to wait for the launch to come up (or
    /// to close it, which cancels it). Surfaced as `409`.
    ///
    /// - A **branch** send: the session has ingested no messages at all, so
    ///   there is nothing to branch from. A *plain* send in that window is not
    ///   refused — it is accepted as a `queued` row and flushed when the launch
    ///   binds — and the composer offers no way to compose a branch there either
    ///   (branching anchors on a message, and there is none), so today only an
    ///   API client reaches this one.
    /// - A **removal**: a still-starting session is not the user's to discard —
    ///   its launch is about to write the very rows a delete would take. This is
    ///   the sibling refusal of [`Self::SessionOpen`], kept apart from it
    ///   because the two ask the user for different things.
    #[error("session is still starting: {0}")]
    SessionSpawning(String),

    /// A delete aimed at a session that is currently open — a live pane
    /// (Claude) or a live terminal-less agent session (Codex). Delta's rows are
    /// only the user's to discard once the session has been closed; a live
    /// session is still driving a process that writes into them.
    ///
    /// Surfaced as `409`, not `400`: the id is a perfectly good one and the
    /// same call succeeds the moment the session is closed — it is the
    /// *target's* current state that forbids the operation, the line
    /// [`Self::LaunchOptionIsBuiltin`] already draws. Kept distinct from
    /// [`Self::SessionSpawning`] (the *other* forbidden state, a session that
    /// has not finished starting) because the two ask the user for different
    /// things: close it first, versus wait for it to come up.
    #[error("session is open: {0}")]
    SessionOpen(String),

    /// A send aimed at a session open on a re-adopted pane whose agent can no
    /// longer deliver hooks to this server
    /// ([`RememberedPane::hooks_unreachable`](crate::ports::RememberedPane::hooks_unreachable)).
    ///
    /// Typing into that pane would reach the agent, but its
    /// `UserPromptSubmit` echo never arrives: the echo deadline would then
    /// inject `Escape` and type the prompt again, interrupting whatever turn is
    /// running and submitting the message twice. So nothing is typed and no
    /// send row is written. The way back is the one the browser's notice
    /// gives: use the terminal, or close the session and send again, which
    /// resumes it with current hook settings. Surfaced as `409`: the request
    /// is fine and succeeds once the session has been closed — it is the
    /// session's current state that forbids it. Refused rather than closing
    /// and resuming automatically, which would kill work in progress.
    #[error("session cannot take sends: its hooks no longer reach this server: {0}")]
    SessionHooksUnreachable(String),

    /// A user-selected working directory is not a usable directory: it does not
    /// exist, is not a directory, or could not be resolved. Surfaced as `400`.
    #[error("invalid working directory: {0}")]
    InvalidWorkdir(String),

    /// A hook reported a `transcript_path` that does not resolve to a `.jsonl`
    /// file under the configured transcript root. Every hook payload names the
    /// JSONL Delta then tails and surfaces to the browser, so an unconfined path
    /// would let a forged (or first, unvalidated) hook point Delta's reader at an
    /// arbitrary file (e.g. `~/.ssh/id_rsa`). Rejected at `register_session` so
    /// the path is never persisted nor read. Surfaced as `400`.
    #[error("invalid transcript path: {0}")]
    InvalidTranscriptPath(String),

    /// A directory could not be read because the process lacks permission.
    /// Surfaced as `403`.
    #[error("permission denied: {0}")]
    WorkdirPermission(String),

    /// A permission decision arrived for a request no browser decision can
    /// reach anymore: the id is unknown, the request was already decided, or
    /// its hook wait ended without one (it timed out, or the hook request was
    /// dropped) and the interactive TUI prompt owns it now.
    /// Surfaced as `409` so the browser switches to guidance chosen by the
    /// provider's `has_terminal` capability.
    #[error("permission request {0} is not awaiting a decision")]
    PermissionNotPending(i64),

    /// A permission decision the session's provider has no meaning for — today
    /// a session-scoped allow posted against a provider that does not declare
    /// [`SessionScopedAllowCapability::Supported`](crate::SessionScopedAllowCapability::Supported).
    /// Surfaced as `400` rather than `409`: nothing is wrong with current
    /// state — the request stays pending and answerable with a plain allow or
    /// deny, and no decision reaches the provider — it is the body's decision
    /// value this provider cannot express. Refused rather than degraded into a
    /// plain allow, which would keep prompting a user who asked to stop being
    /// prompted with nothing on screen saying why.
    #[error(
        "permission request {0} cannot be answered with this decision: \
         the session's provider does not support it"
    )]
    PermissionDecisionUnsupported(i64),

    /// An answer arrived for a question no longer pending: the id is unknown,
    /// it was already answered, or its turn ended. Surfaced as `409` so the
    /// browser falls back to the answer-in-the-terminal guidance.
    #[error("question request {0} is not awaiting an answer")]
    QuestionNotPending(i64),

    /// An answer or cancel arrived for a pending question while a permission
    /// dialog is also pending in the same session. The dialog is drawn over
    /// the TUI, so the keys meant for the question would answer the dialog
    /// instead. Surfaced as `409` with its own code: the question is still
    /// pending, and a retry once the permission is answered can succeed.
    #[error("question request {0} cannot be answered while a permission request is pending")]
    QuestionBlockedByPermission(i64),

    /// The browser's answer to a pending question could not be turned into a
    /// key sequence: a malformed selection, or a sub-case the generator refuses
    /// to drive (multi-select within a multi-question call). Surfaced as `400`.
    #[error("invalid question answer: {0}")]
    InvalidQuestionAnswer(String),

    /// A cancel arrived for a send that can no longer be cancelled: the id is
    /// unknown, the send is already terminal (matched a transcript line, or
    /// was already cancelled), or its echo has already arrived (the turn
    /// carries it in flight). Surfaced as `409` so the browser drops the
    /// cancel control and reconciles its pending strip from the next refetch.
    #[error("send {0} is not cancellable")]
    SendNotCancellable(i64),

    /// A release arrived for a send that is not awaiting one: the id is
    /// unknown, the row was never held for one (neither the boot-time
    /// reconcile nor the echo-deadline park marked it), it was already
    /// released, or it has since been cancelled. Surfaced as `409` so the
    /// browser drops the Send control and reconciles its pending strip from
    /// the next refetch.
    #[error("send {0} is not awaiting a release")]
    SendNotReleasable(i64),

    /// The user asked Delta to stop a session's running turn, but Delta holds
    /// no turn it may stop: the turn machine is not `InFlight`, the session has
    /// no live pane, or the session is terminal-less (Codex is stopped through
    /// `interrupt`). Nothing was sent to the pane. Surfaced as `409` so the
    /// browser explains the refusal and reconciles from the next refetch.
    #[error("session {session_id} has no turn to stop: {reason}")]
    TurnNotStoppable {
        /// The session the stop named.
        session_id: String,
        /// Why the stop was refused.
        reason: TurnStopRefusal,
    },

    /// A clone root was registered twice with the same path. Surfaced as `409`
    /// so the Settings dialog can show an inline "already registered" hint
    /// without a generic failure toast.
    #[error("clone root already registered: {0}")]
    CloneRootDuplicate(String),

    /// A clone was requested into a directory that is not a registered clone
    /// root. Delta only ever writes clones into roots the user registered, so an
    /// unregistered destination is refused before any `gh` process starts.
    /// Surfaced as `400` with a stable code so the browser can say *why* rather
    /// than showing a generic failure.
    #[error("not a registered clone root: {0}")]
    CloneRootNotRegistered(String),

    /// The destination a clone would land on (`<clone_root>/<repo_name>`)
    /// already exists. Delta never clones onto an existing path — there is no
    /// fallback naming — so the request is refused with no job started.
    /// Surfaced as `409` with a stable code so the row can show an inline
    /// "already there" message.
    #[error("clone destination already exists: {0}")]
    CloneDestinationExists(String),

    /// A clone request named an owner or repository that cannot be part of a
    /// path: blank, beginning with `-`, or carrying a path separator, a `..`
    /// segment, or a NUL. Refused as `400` — the destination is built by joining
    /// the name onto the clone root (so accepting one would let a request write
    /// outside the root), and the slug reaches `gh` as a positional argument (so
    /// a leading `-` could be parsed as a flag).
    #[error("invalid repository reference: {0}")]
    InvalidRepositoryRef(String),

    /// A repository looked up on GitHub (`owner/repo`, the payload) that GitHub
    /// does not show this account: it does not exist, or the account cannot
    /// see it (GitHub answers `NOT_FOUND` for both). Surfaced as `404` with a
    /// stable code, so the Repository tab says so and suggests checking `gh`'s
    /// access rather than reporting a failure.
    #[error("{0} was not found on GitHub, or this account cannot see it")]
    GithubRepositoryNotFound(String),

    /// The path Delta's clone of a repository takes in Delta's home
    /// (`<home>/repos/<owner>/<repo>`) is occupied by something that is not a
    /// git workspace (no `.git` under it), so it is neither a clone Delta can
    /// use nor a free place to clone into. Surfaced as `409`: a conflict with
    /// the state of the filesystem, which only the user can clear.
    #[error("not a git workspace where Delta's clone belongs: {0}")]
    DeltaCloneNotAGitWorkspace(String),

    /// A new session was asked to start from a repository (`owner/repo`, the
    /// payload) that has no default branch: it has no commit yet, so no
    /// worktree can be cut from a clone of it. Refused as `409` with a stable
    /// code before anything is created or cloned.
    #[error("{0} has no default branch (it has no commit yet), so no session can start in it")]
    RepositoryHasNoDefaultBranch(String),

    /// A new session was asked to start from a repository (`owner/repo`, the
    /// payload) that Claude Code does not trust yet, and the send carried no
    /// confirmation of it. Refused as `409` with a stable code before anything
    /// is created or cloned: the page asks the user first
    /// (`POST /api/launch-trust`) and sends again with the confirmation.
    #[error("{0} is not trusted yet; confirm trusting it before starting a session in it")]
    RepositoryNeedsTrust(String),

    /// A confirmation or refusal of a branch's own agent settings aimed at a
    /// session that is not waiting for one — it never was, its launch has
    /// already gone on or ended — or, for a confirmation, one naming another
    /// commit than the one the session showed. Surfaced as `409` with a stable
    /// code; the payload says which.
    #[error("{0}")]
    AgentSettingsNotAwaited(String),

    /// A worktree request named a remote branch/ref whose short name git could
    /// mistake for a flag or that carries characters an argument must not: blank,
    /// beginning with `-`, or containing whitespace, an ASCII control character,
    /// or a NUL. The name reaches `git fetch`/`git worktree add` as a positional
    /// argument, so a leading `-` (e.g. `--upload-pack=…`) would be parsed as an
    /// option — argument injection. Refused as `400` before any `git` runs.
    #[error("invalid branch name: {0}")]
    InvalidBranchName(String),

    /// A prompt template was submitted with a blank `label` or a blank `text`
    /// (blank meaning empty once surrounding whitespace is trimmed). Surfaced as
    /// `400`: an unnamed template is unpickable and an empty one inserts
    /// nothing, so neither is worth storing. Only the *check* trims — the stored
    /// text keeps its own leading and trailing whitespace, since a template may
    /// deliberately end with a newline.
    #[error("invalid prompt template: {0}")]
    InvalidPromptTemplate(String),

    /// A board layout was submitted that Delta does not keep: a blank or
    /// overlong `engine`, or a `layout` that is not a JSON object or is over
    /// the size limit. Surfaced as `400`, with the message naming which.
    #[error("invalid board layout: {0}")]
    InvalidBoardLayout(String),

    /// A driver (tmux) failure.
    #[error("tmux driver error: {0}")]
    Tmux(String),

    /// An agent adapter / transport failure (e.g. the app-server connection
    /// dropped, or a provider RPC errored). Reported by a gateway adapter as it
    /// crosses the [`crate::AgentAdapter`] trait boundary. Surfaced as `500`.
    #[error("agent error: {0}")]
    Agent(String),

    /// A selected launch option cannot be applied to the session being started:
    /// it names a field the provider's adapter reserves for Delta, it names the
    /// same field twice, or — for a field the adapter *merges* rather than sets
    /// once, like Codex's `config` object — two selections disagree about one
    /// setting inside it. Reported by a gateway adapter as it renders the launch
    /// request for its provider. Surfaced as `400` with the stable code
    /// `launch_option_rejected` — the request named a selection the server will
    /// not honour, and the message says which one (naming the offending key, or
    /// every conflicting key path at once), so the user can fix the registry
    /// entry (a silent drop or a silent override would leave them debugging an
    /// agent that ignored their setting, or worse, one running somewhere Delta
    /// did not record).
    #[error("launch option rejected: {0}")]
    LaunchOptionRejected(String),

    /// A delete was requested for a launch option Delta *ships* (a row carrying
    /// a `builtin_key`). The declared catalog is the source of truth for those
    /// rows, so they are not the user's to remove: a shipped option that does
    /// not suit is left unticked, and registering your own row is the supported
    /// way to differ.
    ///
    /// Surfaced as `409`, not `400`: the request value is a perfectly good id
    /// and the same call against a user row is honoured — it is the *target's*
    /// current state that forbids the operation, the line
    /// [`Self::PermissionNotPending`] already draws. `PATCH` on the same row
    /// still succeeds; ticking `default_enabled` on a shipped option is the
    /// point of shipping it.
    #[error("launch option {0} is built in and cannot be deleted")]
    LaunchOptionIsBuiltin(i64),

    /// A worktree was requested for a fresh session, but the selected working
    /// directory is not inside a git repository. The caller named a directory
    /// that cannot host a worktree, so this is surfaced as `400`.
    #[error("not a git repository: {0}")]
    WorktreeNotAGitRepo(String),

    /// A worktree removal from Settings → Storage named a path that is not a
    /// directory directly under the worktree base. Only what Delta lists
    /// there is removable from Storage, so anything else is refused before
    /// git or the filesystem is touched. Surfaced as `409`.
    #[error("not a directory directly under the worktree base: {0}")]
    WorktreeOutsideBase(String),

    /// A worktree removal from Settings → Storage named a worktree a listed
    /// session still works in. Removing it would pull the working copy out
    /// from under that session; removing the session is the way to clean it
    /// up. Surfaced as `409`.
    #[error("a listed session still works in this worktree: {0}")]
    WorktreeInUse(String),

    /// A worktree removal without `force` named a worktree with uncommitted
    /// or untracked changes. Delta never destroys work unasked, so the same
    /// removal goes through only when the user confirms the loss (`force`).
    /// Surfaced as `409`.
    #[error("the worktree has uncommitted or untracked changes: {0}")]
    WorktreeDirty(String),

    /// A worktree removal without `force` named a directory git no longer
    /// knows as a worktree (its repository forgot it or is gone), so git
    /// cannot say whether it holds work. Removed only as a plain directory
    /// tree, when the user confirms the loss (`force`). Surfaced as `409`.
    #[error("git does not know this directory as a worktree: {0}")]
    WorktreeNotRegistered(String),

    /// A clone removal from Settings → Storage named a path that is not one
    /// of Delta's clones as the Storage list finds them: a clone the user
    /// made, a path outside `<home>/repos/`, one reached through a symlink or
    /// `..`, or one that does not exist. Nothing is touched. Surfaced as
    /// `409`.
    #[error("not one of Delta's clones: {0}")]
    NotADeltaClone(String),

    /// A git operation (detection or worktree creation) failed. Surfaced as a
    /// `500`: the request was well-formed, but the underlying `git` invocation
    /// errored.
    #[error("git error: {0}")]
    Git(String),

    /// A freshly-accepted session's launch preparation (worktree build, trust
    /// seed, settings write, agent launch) outran its deadline — a `git fetch`
    /// hanging on an unreachable remote or a credential prompt, say. Never
    /// returned to a REST caller: the send was accepted long before this could
    /// happen, so it reaches the browser as the `reason` of a
    /// [`SessionEvent::SpawnFailed`](crate::ports::SessionEvent::SpawnFailed).
    #[error("launch preparation timed out: {0}")]
    LaunchPreparationTimedOut(String),

    /// A freshly-accepted session's worktree build landed on a different path
    /// than the accept phase planned, so the session row's `cwd` names a
    /// directory that does not exist.
    ///
    /// Only reachable for a `use_remote_branch` start point, whose plan is
    /// "reuse the worktree already holding the branch, else create one": a
    /// second session started from the same branch while the first is still
    /// checking out plans the default path, then finds the first session's
    /// worktree at build time. Git forbids one branch in two worktrees, so
    /// there is nothing to build at the planned path and nothing to re-point
    /// the (already persisted) `cwd` at — the launch fails instead of starting
    /// the agent in a directory that is not there. A retry re-plans and, the
    /// worktree now existing, reuses it.
    ///
    /// Never returned to a REST caller: like
    /// [`Self::LaunchPreparationTimedOut`] it happens long after the send was
    /// accepted, so it reaches the browser as the `reason` of a
    /// [`SessionEvent::SpawnFailed`](crate::ports::SessionEvent::SpawnFailed).
    #[error(
        "the worktree for branch {branch} landed on {built}, not on the planned {planned}; \
         retry the session to start it in {built}"
    )]
    WorktreeLandedElsewhere {
        /// The branch the worktree checks out.
        branch: String,
        /// The launch directory the accept phase planned (and stored as `cwd`).
        planned: String,
        /// Where the worktree holding `branch` actually is.
        built: String,
    },

    /// The directory a session's pane was about to be created in does not
    /// exist (or is not a directory).
    ///
    /// tmux does not refuse such a start directory: it starts the pane in the
    /// home directory instead, so the agent would run somewhere the user never
    /// chose. The launch fails before the pane is created. A new launch
    /// reports it as the `reason` of a
    /// [`SessionEvent::SpawnFailed`](crate::ports::SessionEvent::SpawnFailed);
    /// a resume returns it from `open_session`.
    #[error("the launch directory {0} does not exist or is not a directory")]
    LaunchDirMissing(String),

    /// A closed session's directory is gone and the worktree it was cannot be
    /// rebuilt there: the session does not identify a branch to check out (it
    /// recorded no repository or no branch at launch, the recorded branch name
    /// is not a valid one, its repository no longer exists or is not a git
    /// repository, or the branch exists neither locally nor on `origin`), or
    /// the directory lies inside the repository's own checkout, where a
    /// worktree would nest in the user's working tree. Raised by a resume
    /// before anything is created, so no worktree and no pane are left behind.
    ///
    /// A resume (`POST /api/sessions/{id}/open`) returns it as the response
    /// body with a stable code; the message names the directory and the
    /// reason.
    #[error("the session's directory {dir} is gone and cannot be rebuilt as a worktree: {reason}")]
    WorktreeUnrecoverable {
        /// The session's missing working directory.
        dir: String,
        /// Why no branch could be checked out there.
        reason: String,
    },

    /// A freshly-built worktree needs the user's launch confirmation before
    /// Claude Code's trust may be pre-accepted for it — its repository is not
    /// trusted, or its agent configuration differs from the trusted `HEAD` —
    /// and the launch carried no confirmation for the commit the worktree is
    /// actually on (none at all, or one for a commit the branch has since
    /// moved from). Trust is not pre-accepted and the launch stops before the
    /// agent starts; starting the session again shows the confirmation for
    /// what is there now.
    ///
    /// Never returned to a REST caller: it is found after the build, long
    /// after the send was accepted, so it reaches the browser as the `reason`
    /// of a [`SessionEvent::SpawnFailed`](crate::ports::SessionEvent::SpawnFailed).
    #[error(
        "the worktree {workdir} is at commit {commit}, which this launch did not confirm \
         (its repository is not trusted, or its agent configuration differs from the \
         trusted HEAD); start the session again to review it"
    )]
    LaunchNeedsConfirmation {
        /// The worktree the launch built.
        workdir: String,
        /// The commit the worktree is on.
        commit: String,
    },

    /// A `gh` CLI invocation failed despite the gateway reporting gh as
    /// authenticated. Surfaced as `500`. Missing/unauthenticated gh is
    /// NOT routed here — it is reported via the use case's
    /// `gh_available: false` flag so the PR tab degrades gracefully.
    #[error("gh error: {0}")]
    Gh(String),

    /// The `open cwd` request named a path the server does not recognise as a
    /// working directory of any known session/message — the allowlist reject.
    /// Surfaced as `400` with a stable code so the browser can distinguish it
    /// from a generic failure; the click site never sends a path the server
    /// hasn't shown it, so this only fires against a hand-crafted request.
    #[error("path is not in the known-cwd allowlist: {0}")]
    OpenCwdPathNotAllowed(String),

    /// The `open cwd` request named a handler id that is not registered.
    /// Surfaced as `400`: the initial impl only exposes one handler
    /// (`vscode`), so anything else is a client-side bug rather than a server
    /// misconfiguration.
    #[error("unknown open-cwd handler: {0}")]
    OpenCwdUnknownHandler(String),

    /// The path to open names nothing, or something that opening could run.
    /// Surfaced as `400` with a stable code; the browser offers only paths it
    /// has asked about, so the file changed in between.
    #[error("nothing that can be opened at {0}")]
    PathNotOpenable(String),

    /// The external-tool command (e.g. `code`) is not on `PATH`. Surfaced as
    /// `500` with a stable code so the browser can show a specific "VS Code
    /// is not installed" message instead of a generic failure — the user has
    /// an actionable fix (install the shell `code` command).
    #[error("external tool command not found on PATH: {0}")]
    ExternalOpenerCommandNotFound(String),

    /// Spawning the external-tool subprocess failed for a reason other than
    /// missing binary (fork failure, permission denied, etc.). Surfaced as
    /// `500`.
    #[error("external tool spawn failed: {0}")]
    ExternalOpenerSpawnFailed(String),

    /// A transcript read failed. Its kind says whether it is a lasting
    /// refusal or a failure that may pass, and its text and `source` are the
    /// [`TranscriptError`]'s own, so [`crate::with_causes()`] renders the
    /// cause once. Surfaced as `500`.
    #[error(transparent)]
    Transcript(#[from] TranscriptError),

    /// A persistence failure. The store's own error is kept as the
    /// `source`, not repeated in this text, so [`crate::with_causes()`]
    /// renders each level of it once. A store that has only a message wraps
    /// it in an error value ([`Error::store_message`]). Surfaced as `500`.
    #[error("store error")]
    Store(#[source] Box<dyn std::error::Error + Send + Sync>),

    /// Preparing the session working directory failed.
    #[error("workspace error: {0}")]
    Workspace(String),

    /// Issuing `session` its board credential failed (its credentials file
    /// could not be written, say). Fails the launch, like a settings write
    /// that fails. `cause` is kept as the `source`, not repeated in this
    /// text, so [`crate::with_causes()`] renders it once (a failed fresh
    /// launch's `spawn_failed` carries that rendering). Surfaced as `500`.
    #[error("could not issue the board credential of session {session}")]
    BoardCredential {
        session: String,
        #[source]
        cause: Box<dyn std::error::Error + Send + Sync>,
    },

    /// An internal coordination failure: a session actor went away before
    /// answering (only reachable during tear-down, or after an actor panic).
    /// Surfaced as `500`.
    #[error("internal error: {0}")]
    Internal(String),
}

impl Error {
    /// A [`Error::Store`] whose cause is only a message, for a store that
    /// has no error value of its own to keep (an in-memory store, say).
    pub fn store_message(message: impl Into<String>) -> Self {
        Self::Store(message.into().into())
    }
}

/// Convenience result alias for this crate.
pub type Result<T> = std::result::Result<T, Error>;
