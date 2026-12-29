//! The launch-trust rule: when Delta may pre-accept Claude Code's workspace
//! trust for a worktree it builds, and the check the new-session flow runs
//! before launching so the user can confirm what would otherwise be trusted
//! silently.
//!
//! Trust is what lets a project's checked-in agent configuration take effect
//! without a prompt, and the content of a worktree made from a remote branch
//! is decided by that branch's author, not by the user. So Delta pre-accepts
//! only where the user has already made the decision:
//!
//! - **Rule A** — the repository the worktree comes from (the one the user
//!   picked) is trusted in Claude Code's config. An untrusted repository needs
//!   confirmation; confirming it records trust for the repository root too,
//!   so the question is asked once per repository.
//! - **Rule B** — for a worktree started from a remote branch, the branch's
//!   agent configuration ([`is_agent_config_path`]) is identical to the
//!   repository `HEAD` the user trusts. Any difference needs confirmation,
//!   with the diff shown.
//!
//! For a worktree of one of **Delta's own clones** (`<home>/repos/<owner>/
//! <repo>`, which the user never works in, so its `HEAD` says nothing about
//! what they trust) rule B compares differently:
//!
//! - **Rule A** still holds, but the repository is asked about before Delta
//!   clones it ([`InteractorCore::check_repository_launch_trust`]), and
//!   trusting it covers whatever later reaches its default branch: a worktree
//!   off `HEAD` or off the default branch launches without asking.
//! - **Rule B'** — a worktree on another branch compares the branch with its
//!   merge base with the default branch: only what the branch itself changes
//!   in agent configuration is asked about. It is asked after the build, by
//!   the session itself, which waits with the diff
//!   ([`AgentSettingsConfirmation`]) until the user confirms that commit or
//!   refuses it (the `agent_settings` lifecycle module).
//!
//! The confirmation is bound to a commit: [`LaunchTrustCheck::commit`] is
//! what the user confirms, the launch carries it back
//! ([`WorktreeSpec::confirmed_commit`]), and the launch task re-applies the
//! rule to the commit the built worktree is actually on. A confirmation for
//! any other commit counts for nothing ([`Error::LaunchNeedsConfirmation`]).
//! Every comparison reads git objects; nothing in the worktree is read as a
//! file.
//!
//! [`WorktreeSpec::confirmed_commit`]: crate::WorktreeSpec::confirmed_commit

use crate::agent::AgentProvider;
use crate::agent_settings_confirmation::AgentSettingsConfirmation;
use crate::error::{Error, Result};
use crate::interactor::session_actor::runtime::{LaunchingSpawn, PlannedWorktree};
use crate::interactor::InteractorCore;
use crate::launch_trust::{
    is_agent_config_path, truncate_diff, AgentConfigChange, LaunchTrustCheck, MAX_DIFFED_PATHS,
};
use crate::ports::{
    GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace, WorktreeStartPoint,
};
use crate::RepositoryRef;

use super::worktree_launch_dir::check_ref_name;

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Whether launching a new `provider` session in a worktree of `workdir`
    /// started from `start_point` needs the user's confirmation, and what to
    /// show them if so.
    ///
    /// Backs `POST /api/launch-trust`, which the new-session flow calls before
    /// sending. It creates nothing — no worktree, no session — and writes
    /// nothing to Claude Code's config; for a remote start point it runs the
    /// same fetch the build would, so the commit it reports is the one the
    /// build will check out unless the branch moves in between (which the
    /// launch then catches; see the module docs).
    ///
    /// No confirmation is needed where Delta pre-accepts nothing: a provider
    /// that does not run Claude Code in a pane, or a `use_remote_branch` start
    /// point whose branch is already checked out in a worktree outside the
    /// worktree base (it is reused, and Claude Code's own dialog applies
    /// there) or in one that is already trusted.
    pub async fn check_launch_trust(
        &self,
        workdir: &str,
        start_point: &WorktreeStartPoint,
        provider: AgentProvider,
    ) -> Result<LaunchTrustCheck> {
        if self.adapter_backed_factory(provider).is_some() {
            return Ok(LaunchTrustCheck::not_applicable());
        }
        if let WorktreeStartPoint::RemoteBranch(name) | WorktreeStartPoint::UseRemoteBranch(name) =
            start_point
        {
            check_ref_name(name)?;
        }
        let dir = self.workspace.resolve_existing_dir(workdir).await?;
        let repo_root = self
            .git_worktree
            .repo_root(&dir)
            .await?
            .ok_or_else(|| Error::WorktreeNotAGitRepo(dir.clone()))?;
        if let WorktreeStartPoint::UseRemoteBranch(name) = start_point {
            if let Some(existing) = self
                .git_worktree
                .worktree_path_for_branch(&repo_root, name)
                .await?
            {
                if !super::is_under_worktree_base(&self.worktree_base, &existing)
                    || self.git_worktree.is_dir_trusted(&existing).await?
                {
                    return Ok(LaunchTrustCheck::not_applicable());
                }
            }
        }
        let commit = self
            .git_worktree
            .launch_commit(&repo_root, start_point)
            .await?;
        Ok(self
            .assess_launch_trust(&repo_root, start_point, commit)
            .await?
            .check)
    }

    /// Whether starting a new `provider` session from `repository` — in a
    /// worktree of Delta's own clone of it, cloned first when it is not there
    /// — needs the user to trust the repository first.
    ///
    /// Backs `POST /api/launch-trust` with a `repository`. The question is
    /// the repository's alone: there may be no clone to read yet, and
    /// trusting the repository covers its default branch. What a branch
    /// other than the default changes in agent configuration is asked after
    /// the clone, by the session itself (rule B' in the module docs). So the
    /// answer is [`LaunchTrustCheck::repository_untrusted`] with no commit and
    /// no diff, or nothing to confirm. Creates nothing and fetches nothing.
    ///
    /// A provider that does not run Claude Code in a pane never needs it.
    pub async fn check_repository_launch_trust(
        &self,
        repository: &RepositoryRef,
        start_point: &WorktreeStartPoint,
        provider: AgentProvider,
    ) -> Result<LaunchTrustCheck> {
        if let WorktreeStartPoint::RemoteBranch(name) | WorktreeStartPoint::UseRemoteBranch(name) =
            start_point
        {
            check_ref_name(name)?;
        }
        let clone = self
            .locate_delta_clone(&repository.owner, &repository.name)
            .await?;
        if self.adapter_backed_factory(provider).is_some() {
            return Ok(LaunchTrustCheck::not_applicable());
        }
        Ok(LaunchTrustCheck {
            repository_untrusted: !self.is_delta_clone_trusted(&clone.path).await?,
            commit: None,
            agent_config_changes: Vec::new(),
        })
    }

    /// Whether Claude Code trusts Delta's clone at `path` (there or not
    /// yet), read under [`Self::delta_clone_trust_path`].
    pub(in crate::interactor) async fn is_delta_clone_trusted(&self, path: &str) -> Result<bool> {
        let trust_path = self.delta_clone_trust_path(path).await;
        self.git_worktree.is_dir_trusted(&trust_path).await
    }

    /// Record that the user trusts Delta's clone at `path`, there or not yet,
    /// under [`Self::delta_clone_trust_path`] — where the launch reads it once
    /// the clone is there, and where removing the clone forgets it.
    pub(in crate::interactor) async fn record_delta_clone_trust(&self, path: &str) -> Result<()> {
        let trust_path = self.delta_clone_trust_path(path).await;
        tracing::info!(
            path = trust_path,
            "recording the user's trust in Delta's clone"
        );
        self.git_worktree.record_dir_trust(&trust_path).await
    }

    /// Apply rules A and B (B' for one of Delta's own clones) to a worktree of
    /// `repo_root`, started from `start_point`, that is (or will be) on
    /// `commit`.
    async fn assess_launch_trust(
        &self,
        repo_root: &str,
        start_point: &WorktreeStartPoint,
        commit: String,
    ) -> Result<LaunchTrustAssessment> {
        let delta_clone = self.is_delta_clone_root(repo_root).await;
        let repository_untrusted = !self.git_worktree.is_dir_trusted(repo_root).await?;
        let agent_config_changes = match start_point {
            // A new branch off the user's own `HEAD` carries exactly the
            // content the user has checked out — and off a Delta clone's
            // `HEAD`, its default branch, which trusting the repository
            // covers; only rule A applies.
            WorktreeStartPoint::Head => Vec::new(),
            WorktreeStartPoint::RemoteBranch(_) | WorktreeStartPoint::UseRemoteBranch(_) => {
                let trusted = if delta_clone {
                    self.default_branch_merge_base(repo_root, &commit).await?
                } else {
                    self.git_worktree.head_commit(repo_root).await?
                };
                self.agent_config_changes(repo_root, &trusted, &commit)
                    .await?
            }
        };
        Ok(LaunchTrustAssessment {
            check: LaunchTrustCheck {
                repository_untrusted,
                commit: Some(commit),
                agent_config_changes,
            },
            delta_clone,
        })
    }

    /// What rule B' compares `commit` against in Delta's clone at
    /// `repo_root`: its merge base with the default branch
    /// (`origin/<default>`, or `HEAD` when the clone names none). The default
    /// branch's own tip is its own merge base, so a worktree on the default
    /// branch compares equal. Two commits that share no history compare
    /// against the default branch itself.
    async fn default_branch_merge_base(&self, repo_root: &str, commit: &str) -> Result<String> {
        let default = match self.git_worktree.default_branch(repo_root).await? {
            Some(name) => format!("refs/remotes/origin/{name}"),
            None => "HEAD".to_owned(),
        };
        Ok(self
            .git_worktree
            .merge_base(repo_root, commit, &default)
            .await?
            .unwrap_or(default))
    }

    /// The agent-configuration paths whose content differs between `trusted`
    /// (what the user trusts) and `commit` in `repo_root`, each with its diff
    /// (bounded by [`MAX_DIFFED_PATHS`] and the per-diff size limit).
    async fn agent_config_changes(
        &self,
        repo_root: &str,
        trusted: &str,
        commit: &str,
    ) -> Result<Vec<AgentConfigChange>> {
        let mut changes = Vec::new();
        for path in self
            .git_worktree
            .changed_paths(repo_root, trusted, commit)
            .await?
            .into_iter()
            .filter(|path| is_agent_config_path(path))
        {
            let (diff, diff_truncated) = if changes.len() < MAX_DIFFED_PATHS {
                truncate_diff(
                    self.git_worktree
                        .file_diff(repo_root, trusted, commit, &path)
                        .await?,
                )
            } else {
                (String::new(), true)
            };
            changes.push(AgentConfigChange {
                path,
                diff,
                diff_truncated,
            });
        }
        Ok(changes)
    }

    /// Pre-accept Claude Code's trust for a launch's directory where the
    /// launch-trust rule allows it, on the launch task, once the worktree is
    /// built and before the agent starts.
    ///
    /// Only a git working tree under Delta's worktree base is ever
    /// pre-accepted: a directory the user pointed Delta at keeps Claude Code's
    /// own dialog, since pre-accepting it would also silence the dialog in the
    /// user's plain `claude` sessions there. Within the base:
    ///
    /// - a directory already trusted (a reused worktree) only has its keys
    ///   refreshed;
    /// - a worktree this launch built is pre-accepted when rules A and B (B'
    ///   for Delta's own clones) hold for the commit it is on, or when the
    ///   launch confirmed exactly that commit — in which case an untrusted
    ///   repository is recorded as trusted too;
    /// - a worktree of one of Delta's own clones whose repository is trusted
    ///   but whose branch changes agent configuration of its own is not
    ///   pre-accepted yet: the returned [`AgentSettingsConfirmation`] is what
    ///   the session waits for the user to confirm (rule B');
    /// - anything else fails the launch with [`Error::LaunchNeedsConfirmation`]
    ///   rather than starting the agent behind a dialog nobody can answer.
    ///
    /// `None` means trust was settled (pre-accepted, or left to Claude Code's
    /// own dialog) and the launch goes on.
    pub(super) async fn pre_accept_launch_trust(
        &self,
        launching: &LaunchingSpawn,
    ) -> Result<Option<AgentSettingsConfirmation>> {
        let workdir = &launching.workdir;
        if !super::is_under_worktree_base(&self.worktree_base, workdir) {
            return Ok(None);
        }
        if self.git_worktree.is_dir_trusted(workdir).await? {
            self.git_worktree.ensure_dir_trusted(workdir).await?;
            return Ok(None);
        }
        let Some(PlannedWorktree {
            repo_root, spec, ..
        }) = &launching.worktree
        else {
            // A directory this launch did not build and the user has not
            // trusted: nothing about it was confirmed, so leave it to Claude
            // Code's own dialog.
            return Ok(None);
        };
        let commit = self.git_worktree.head_commit(workdir).await?;
        let LaunchTrustAssessment { check, delta_clone } = self
            .assess_launch_trust(repo_root, &spec.start_point, commit.clone())
            .await?;
        if check.needs_confirmation() {
            if spec.confirmed_commit.as_deref() != Some(commit.as_str()) {
                if let (true, false, Some(branch)) = (
                    delta_clone,
                    check.repository_untrusted,
                    start_point_branch(&spec.start_point),
                ) {
                    tracing::info!(
                        workdir = %workdir,
                        commit = %commit,
                        branch,
                        agent_config_changes = check.agent_config_changes.len(),
                        "the branch changes agent configuration of its own; the session \
                         waits for the user to confirm it"
                    );
                    return Ok(Some(AgentSettingsConfirmation {
                        branch: branch.to_owned(),
                        commit,
                        agent_config_changes: check.agent_config_changes,
                    }));
                }
                tracing::warn!(
                    workdir = %workdir,
                    commit = %commit,
                    confirmed = ?spec.confirmed_commit,
                    repository_untrusted = check.repository_untrusted,
                    agent_config_changes = check.agent_config_changes.len(),
                    "not pre-accepting Claude Code's trust: the launch did not confirm this commit"
                );
                return Err(Error::LaunchNeedsConfirmation {
                    workdir: workdir.clone(),
                    commit,
                });
            }
            if check.repository_untrusted {
                self.git_worktree.record_dir_trust(repo_root).await?;
            }
        }
        self.git_worktree.ensure_dir_trusted(workdir).await?;
        Ok(None)
    }
}

/// What [`InteractorCore::assess_launch_trust`] found: the check, and whether
/// the repository is one of Delta's own clones (whose rule B' lets a session
/// wait for the user instead of failing).
struct LaunchTrustAssessment {
    check: LaunchTrustCheck,
    delta_clone: bool,
}

/// The branch a remote start point names; `None` for `Head`.
fn start_point_branch(start_point: &WorktreeStartPoint) -> Option<&str> {
    match start_point {
        WorktreeStartPoint::Head => None,
        WorktreeStartPoint::RemoteBranch(name) | WorktreeStartPoint::UseRemoteBranch(name) => {
            Some(name)
        }
    }
}
