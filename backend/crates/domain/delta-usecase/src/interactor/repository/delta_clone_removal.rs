//! Removing one of Delta's own clones (`<home>/repos/<owner>/<repo>`) when no
//! listed session uses it and it holds no work — the clone step of erasing
//! everything, and of removing one clone from Settings → Storage — and the
//! check both it and the Storage list make.
//!
//! Removing a session never removes a clone: something outside Delta (a
//! symlink, a path in a configuration file or a script) may point into it, and
//! nothing can find every such reference. Only the user, from Storage, or
//! erasing everything, which removes all Delta made, removes one.
//!
//! A clone the user made (under a registered clone root, or anywhere else) is
//! never a candidate, and git is not asked anything about it.

use std::path::{Path, PathBuf};

use delta_model::Session;

use crate::interactor::InteractorCore;
use crate::ports::{CloneWork, GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::session_removal::{DiskItem, KeepReason, SessionRemoval};

use super::delta_clones::{is_owner_and_repo, repos_dir};
use super::scan::scan_delta_home_repos;

/// One of Delta's clones under its home, as the home scan finds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::interactor) struct DeltaCloneCandidate {
    /// The clone's path, resolved the way the home scan resolves it — what
    /// a removal reports and removes.
    pub(in crate::interactor) path: String,
    /// The clone's `<owner>` and `<repo>` directory names under `repos/`: a
    /// session that still waits for Delta to clone that repository uses the
    /// clone too, before its row names the clone's path.
    owner: String,
    repo: String,
}

impl DeltaCloneCandidate {
    /// The repository the clone is of, `<owner>/<repo>`, as its directories
    /// under `repos/` name it.
    pub(in crate::interactor) fn repository(&self) -> String {
        format!("{}/{}", self.owner, self.repo)
    }
}

/// What [`InteractorCore::delta_clone_check`] found about one of Delta's
/// clones: why removing it now would keep it, and the sessions that use it.
#[derive(Debug)]
pub(in crate::interactor) struct DeltaCloneCheck {
    /// Why removing it now would keep it; `None` when it can be removed.
    pub(in crate::interactor) blocker: Option<KeepReason>,
    /// The sessions that use it: non-empty exactly when `blocker` is
    /// [`KeepReason::InUseByAnotherSession`].
    pub(in crate::interactor) sessions: Vec<DeltaCloneSession>,
}

impl DeltaCloneCheck {
    /// Kept for `reason`, which is not that a session uses it.
    fn kept(reason: KeepReason) -> Self {
        Self {
            blocker: Some(reason),
            sessions: Vec::new(),
        }
    }
}

/// A listed session that uses one of Delta's clones.
#[derive(Debug)]
pub(in crate::interactor) struct DeltaCloneSession {
    pub(in crate::interactor) session: Session,
    /// Whether it waits for Delta's clone of the clone's repository (it is
    /// preparing), rather than only having the clone as its `repo_root` or
    /// `cwd`.
    pub(in crate::interactor) waiting: bool,
}

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Every clone under Delta's home, resolved — what erasing everything
    /// considers once every session is gone, and what Settings → Storage
    /// lists and removes from. Empty without a home.
    ///
    /// The scan follows symlinks, so an `<owner>` or `<repo>` entry that is a
    /// symlink to a directory elsewhere (a clone root of the user's, say)
    /// resolves outside `repos/`; such a clone is the user's, not Delta's,
    /// and is dropped here.
    pub(in crate::interactor) async fn delta_home_clones(&self) -> Vec<DeltaCloneCandidate> {
        let (Some(home), Some(repos)) = (&self.delta_home, self.resolved_repos_dir().await) else {
            return Vec::new();
        };
        scan_delta_home_repos(&repos_dir(home))
            .await
            .into_iter()
            .filter_map(|clone| {
                let (owner, repo) = clone_owner_and_repo(&repos, Path::new(&clone.path))?;
                Some(DeltaCloneCandidate {
                    path: clone.path,
                    owner,
                    repo,
                })
            })
            .collect()
    }

    /// Why Delta's clone `clone` cannot be removed now, or `None` when it can:
    /// no listed session uses it and it holds no work. The reason half of
    /// [`Self::delta_clone_check`].
    pub(in crate::interactor) async fn delta_clone_blocker(
        &self,
        clone: &DeltaCloneCandidate,
    ) -> Option<KeepReason> {
        self.delta_clone_check(clone).await.blocker
    }

    /// Why Delta's clone `clone` cannot be removed now (`None` when it can:
    /// no listed session uses it and it holds no work), with the sessions
    /// that use it.
    ///
    /// - A session uses it when its `repo_root` or `cwd` is the clone — every
    ///   session Delta still lists, closed ones included, since a closed one
    ///   can be resumed — or when it still waits for Delta's clone of the
    ///   clone's repository: a `preparing` session, whether its clone is
    ///   still running or has finished and its launch has not written the
    ///   clone into its row yet ([`KeepReason::InUseByAnotherSession`]).
    ///   Those sessions are the check's [`DeltaCloneCheck::sessions`].
    /// - Otherwise git is asked ([`GitWorktree::clone_work`]): a worktree
    ///   made from it, uncommitted changes, commits on no remote, or a stash
    ///   ([`KeepReason::WorktreeLeft`], [`KeepReason::Dirty`],
    ///   [`KeepReason::UnpushedCommits`], [`KeepReason::Stash`]).
    ///
    /// A check that fails is logged at `warn` and answers
    /// [`KeepReason::Failed`]: nothing can say the clone holds no work. What
    /// the Storage list shows for each clone, and what every removal asks
    /// right before it removes one.
    pub(in crate::interactor) async fn delta_clone_check(
        &self,
        clone: &DeltaCloneCandidate,
    ) -> DeltaCloneCheck {
        let path = clone.path.as_str();
        match self.delta_clone_sessions(clone).await {
            Ok(sessions) if sessions.is_empty() => {}
            Ok(sessions) => {
                return DeltaCloneCheck {
                    blocker: Some(KeepReason::InUseByAnotherSession),
                    sessions,
                }
            }
            Err(err) => {
                tracing::warn!(
                    path,
                    error = %crate::with_causes(&err),
                    "could not check whether a session uses Delta's clone"
                );
                return DeltaCloneCheck::kept(KeepReason::Failed(crate::with_causes(&err)));
            }
        }
        match self.git_worktree.clone_work(path).await {
            Ok(None) => DeltaCloneCheck {
                blocker: None,
                sessions: Vec::new(),
            },
            Ok(Some(work)) => DeltaCloneCheck::kept(keep_reason(work)),
            Err(err) => {
                tracing::warn!(
                    path,
                    error = %crate::with_causes(&err),
                    "checking Delta's clone for work failed"
                );
                DeltaCloneCheck::kept(KeepReason::Failed(crate::with_causes(&err)))
            }
        }
    }

    /// Remove Delta's clone `clone` when nothing keeps it
    /// ([`Self::delta_clone_blocker`], asked right before), and report it in
    /// `removal`: removed (with its trust entry), or kept with the reason.
    ///
    /// A clone nothing keeps is removed recursively — files git ignores with
    /// it; then the `~/.claude.json` trust entry for its path is forgotten (a
    /// failure there is a kept trust entry, never an undone removal), and the
    /// `<home>/repos/<owner>` directory it leaves empty is removed. The home
    /// and its `repos/` are not this step's to remove.
    ///
    /// Any failure other than git's own answers is logged at `warn` and keeps
    /// the clone with [`KeepReason::Failed`]; nothing here fails a removal.
    pub(in crate::interactor) async fn remove_unused_delta_clone(
        &self,
        clone: &DeltaCloneCandidate,
        removal: &mut SessionRemoval,
    ) {
        let path = clone.path.as_str();
        let item = DiskItem::Clone(path.to_owned());

        if let Some(reason) = self.delta_clone_blocker(clone).await {
            tracing::info!(path, ?reason, "kept Delta's clone");
            removal.kept(item, reason);
            return;
        }

        if let Err(err) = self.workspace.remove_dir_tree(path).await {
            tracing::warn!(
                path,
                error = %crate::with_causes(&err),
                "removing Delta's clone failed; keeping it"
            );
            removal.kept(item, KeepReason::Failed(crate::with_causes(&err)));
            return;
        }
        tracing::info!(path, "removed Delta's clone");
        removal.removed(item);

        let trust = DiskItem::TrustEntry(path.to_owned());
        match self.git_worktree.forget_dir_trusted(path).await {
            Ok(()) => removal.removed(trust),
            Err(err) => {
                tracing::warn!(
                    path,
                    error = %crate::with_causes(&err),
                    "forgetting the removed clone's trust entry failed"
                );
                removal.kept(trust, KeepReason::Failed(crate::with_causes(&err)));
            }
        }

        // Housekeeping: an owner directory left empty goes too. Nothing is
        // kept or lost if this fails, so it is not reported.
        if let Some(owner_dir) = Path::new(path).parent().and_then(Path::to_str) {
            match self.workspace.remove_empty_dir(owner_dir).await {
                Ok(true) => tracing::info!(dir = owner_dir, "removed the emptied owner directory"),
                Ok(false) => {}
                Err(err) => tracing::warn!(
                    dir = owner_dir,
                    error = %crate::with_causes(&err),
                    "removing the emptied owner directory failed"
                ),
            }
        }
    }

    /// The listed sessions that use `clone`, by its resolved path or by the
    /// path under Delta's home as configured (which differs when the home is
    /// reached through a symlink), or that wait for Delta's clone of its
    /// repository; each once, the waiting ones marked. In the order found:
    /// the sessions naming the resolved path, then those naming only the
    /// configured one, then those only waiting, each group in the store's
    /// order (most recently active first).
    ///
    /// The wait counts on its own because a preparing row names the clone by
    /// the path the clone was located at, not resolved, and only the launch
    /// writes it as the session's `repo_root`: between the clone finishing
    /// and that write, the path checks alone could miss the session that is
    /// about to launch in the clone.
    async fn delta_clone_sessions(
        &self,
        clone: &DeltaCloneCandidate,
    ) -> crate::Result<Vec<DeltaCloneSession>> {
        let mut names = vec![clone.path.clone()];
        if let Some(home) = self.delta_home.as_deref() {
            let configured = Path::new(&repos_dir(home))
                .join(&clone.owner)
                .join(&clone.repo)
                .to_string_lossy()
                .into_owned();
            if configured != clone.path {
                names.push(configured);
            }
        }
        let mut found: Vec<DeltaCloneSession> = Vec::new();
        for name in &names {
            for session in self.store.sessions_using_dir(name).await? {
                if !found.iter().any(|known| known.session.id == session.id) {
                    found.push(DeltaCloneSession {
                        session,
                        waiting: false,
                    });
                }
            }
        }
        for session in self
            .store
            .sessions_awaiting_repository(&clone.owner, &clone.repo)
            .await?
        {
            match found
                .iter_mut()
                .find(|known| known.session.id == session.id)
            {
                Some(known) => known.waiting = true,
                None => found.push(DeltaCloneSession {
                    session,
                    waiting: true,
                }),
            }
        }
        Ok(found)
    }

    /// Delta's home's `repos/`, resolved; `None` without a home, or when it
    /// does not exist (then there are no clones of Delta's to consider).
    async fn resolved_repos_dir(&self) -> Option<PathBuf> {
        let home = self.delta_home.as_deref()?;
        tokio::fs::canonicalize(repos_dir(home)).await.ok()
    }
}

/// The `<owner>` and `<repo>` names of the resolved `dir` when it is
/// `<repos>/<owner>/<repo>` for the resolved `repos`, with neither name a
/// clone still being assembled; `None` otherwise.
fn clone_owner_and_repo(repos: &Path, dir: &Path) -> Option<(String, String)> {
    let rest = dir.strip_prefix(repos).ok()?;
    if !is_owner_and_repo(rest) {
        return None;
    }
    let mut names = rest
        .components()
        .map(|name| name.as_os_str().to_string_lossy().into_owned());
    Some((names.next()?, names.next()?))
}

/// The reason the work git found keeps a clone.
pub(in crate::interactor) fn keep_reason(work: CloneWork) -> KeepReason {
    match work {
        CloneWork::Worktree => KeepReason::WorktreeLeft,
        CloneWork::Uncommitted => KeepReason::Dirty,
        CloneWork::UnpushedCommits => KeepReason::UnpushedCommits,
        CloneWork::Stash => KeepReason::Stash,
    }
}
