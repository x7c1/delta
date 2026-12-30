//! Removing Delta's own clones (`<home>/repos/<owner>/<repo>`) once no listed
//! session uses them and they hold no work — the clone step shared by the
//! three ways sessions are removed: a single removal, the bulk removal of old
//! sessions, and erasing everything — and the preview of what erasing would
//! do to each.
//!
//! A clone the user made (under a registered clone root, or anywhere else) is
//! never a candidate, and git is not asked anything about it.

use std::path::{Path, PathBuf};

use delta_model::{Session, SessionId};

use crate::delta_home_clone::DeltaHomeClone;
use crate::interactor::InteractorCore;
use crate::ports::{CloneWork, GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::session_removal::{DiskItem, KeepReason, SessionRemoval};

use super::delta_clones::{is_owner_and_repo, repos_dir};
use super::scan::scan_delta_home_repos;

/// One of Delta's clones a removal considers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::interactor) struct DeltaCloneCandidate {
    /// The clone's path, resolved the way the home scan resolves it — what
    /// the removal reports and removes.
    pub(in crate::interactor) path: String,
    /// The paths a session's row named the clone by, when they differ from
    /// [`Self::path`] (a home reached through a symlink): another session
    /// may have recorded the clone the same way, so each is checked too.
    names: Vec<String>,
    /// The clone's `<owner>` and `<repo>` directory names under `repos/`: a
    /// session that still waits for Delta to clone that repository uses the
    /// clone too, before its row names the clone's path the way the removal
    /// resolves it.
    owner: String,
    repo: String,
}

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Delta's clone `session` (whose row is already deleted) worked from, or
    /// `None` when it worked from none.
    ///
    /// The session's `repo_root`, then its `cwd`, is resolved (symlinks and
    /// all) and compared with Delta's home's resolved `repos/`: a directory
    /// exactly two levels below it, neither level a clone in progress, is one of
    /// Delta's clones. A `cwd` below a clone (a subdirectory of it) does not
    /// count; a `cwd` in a worktree is not under `repos/`. Without a home, or
    /// when either path cannot be resolved (gone from disk), there is none.
    pub(in crate::interactor) async fn delta_clone_of(
        &self,
        session: &Session,
    ) -> Option<DeltaCloneCandidate> {
        let repos = self.resolved_repos_dir().await?;
        let mut found: Option<DeltaCloneCandidate> = None;
        for dir in [session.repo_root.as_deref(), Some(session.cwd.as_str())]
            .into_iter()
            .flatten()
        {
            let Ok(resolved) = tokio::fs::canonicalize(dir).await else {
                continue;
            };
            let Some((owner, repo)) = clone_owner_and_repo(&repos, &resolved) else {
                continue;
            };
            let path = resolved.to_string_lossy().into_owned();
            match &mut found {
                None => {
                    found = Some(DeltaCloneCandidate {
                        names: (dir != path).then(|| dir.to_owned()).into_iter().collect(),
                        path,
                        owner,
                        repo,
                    });
                }
                Some(candidate) if candidate.path == path => {
                    if dir != path && !candidate.names.iter().any(|name| name == dir) {
                        candidate.names.push(dir.to_owned());
                    }
                }
                Some(_) => {}
            }
        }
        found
    }

    /// Every clone under Delta's home, resolved as [`Self::delta_clone_of`]
    /// resolves one — what erasing everything considers once every session is
    /// gone. Empty without a home.
    ///
    /// The scan follows symlinks, so an `<owner>` or `<repo>` entry that is a
    /// symlink to a directory elsewhere (a clone root of the user's, say)
    /// resolves outside `repos/`; such a clone is the user's, not Delta's,
    /// and is dropped here, as [`Self::delta_clone_of`] drops it.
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
                    names: Vec::new(),
                    owner,
                    repo,
                })
            })
            .collect()
    }

    /// Every clone under Delta's home ([`Self::delta_home_clones`], the
    /// clones erasing everything considers) with what the erase would do to
    /// it once every session is gone: remove it, or keep it because it holds
    /// work. A check that fails is reported as a kept clone with
    /// [`KeepReason::Failed`], as the erase would keep it. Empty without a
    /// home. Changes nothing.
    ///
    /// The erase removes the clean worktrees under the worktree base before
    /// it asks git about the clones, so git is asked here as the erase will
    /// find each clone: without counting those worktrees
    /// ([`Self::worktrees_removed_without_force`],
    /// [`GitWorktree::clone_work_disregarding`]). A clone whose only
    /// worktrees are such ones reads as removed; one with a worktree the
    /// erase keeps (a dirty one, or one outside the worktree base) reads
    /// [`KeepReason::WorktreeLeft`].
    pub async fn preview_delta_home_clones(&self) -> Vec<DeltaHomeClone> {
        let clones_found = self.delta_home_clones().await;
        if clones_found.is_empty() {
            return Vec::new();
        }
        let removed_worktrees = self.worktrees_removed_without_force().await;
        let mut clones = Vec::with_capacity(clones_found.len());
        for clone in clones_found {
            let kept = match self
                .git_worktree
                .clone_work_disregarding(&clone.path, &removed_worktrees)
                .await
            {
                Ok(None) => None,
                Ok(Some(work)) => Some(keep_reason(work)),
                Err(err) => {
                    tracing::warn!(
                        path = clone.path,
                        error = %crate::with_causes(&err),
                        "checking Delta's clone for work failed; erasing would keep it"
                    );
                    Some(KeepReason::Failed(crate::with_causes(&err)))
                }
            };
            clones.push(DeltaHomeClone {
                path: clone.path,
                kept,
            });
        }
        clones
    }

    /// The clone step of removing session `id` (whose row, `session`, is
    /// already deleted): the clone it worked from, when that is one of
    /// Delta's, settled by [`Self::remove_unused_delta_clone`] into `removal`.
    /// Nothing at all for a session that worked from no clone of Delta's.
    pub(in crate::interactor) async fn remove_session_delta_clone(
        &self,
        id: &SessionId,
        session: &Session,
        removal: &mut SessionRemoval,
    ) {
        if let Some(clone) = self.delta_clone_of(session).await {
            tracing::debug!(session_id = %id, path = clone.path, "considering Delta's clone the session worked from");
            self.remove_unused_delta_clone(&clone, removal).await;
        }
    }

    /// Remove Delta's clone `clone` when no listed session uses it and it
    /// holds no work, and report it in `removal`: removed (with its trust
    /// entry), or kept with the reason.
    ///
    /// - A session uses it when its `repo_root` or `cwd` is the clone — every
    ///   session Delta still lists, closed ones included, since a closed one
    ///   can be resumed — or when it still waits for Delta's clone of the
    ///   clone's repository: a `preparing` session, whether its clone is
    ///   still running or has finished and its launch has not written the
    ///   clone into its row yet. Kept with
    ///   [`KeepReason::InUseByAnotherSession`].
    /// - Otherwise git is asked ([`GitWorktree::clone_work`]): a worktree
    ///   left, uncommitted changes, commits on no remote, or a stash keep it
    ///   ([`KeepReason::WorktreeLeft`], [`KeepReason::Dirty`],
    ///   [`KeepReason::UnpushedCommits`], [`KeepReason::Stash`]).
    /// - A clone that holds none is removed recursively; then the
    ///   `~/.claude.json` trust entry for its path is forgotten (a failure
    ///   there is a kept trust entry, never an undone removal), and the
    ///   `<home>/repos/<owner>` directory it leaves empty is removed. The
    ///   home and its `repos/` are not this step's to remove.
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

        match self.delta_clone_in_use(clone).await {
            Ok(false) => {}
            Ok(true) => {
                removal.kept(item, KeepReason::InUseByAnotherSession);
                return;
            }
            Err(err) => {
                tracing::warn!(
                    path,
                    error = %crate::with_causes(&err),
                    "could not check whether a session uses Delta's clone; keeping it"
                );
                removal.kept(item, KeepReason::Failed(crate::with_causes(&err)));
                return;
            }
        }

        match self.git_worktree.clone_work(path).await {
            Ok(None) => {}
            Ok(Some(work)) => {
                tracing::info!(path, ?work, "kept Delta's clone, which holds work");
                removal.kept(item, keep_reason(work));
                return;
            }
            Err(err) => {
                tracing::warn!(
                    path,
                    error = %crate::with_causes(&err),
                    "checking Delta's clone for work failed; keeping it"
                );
                removal.kept(item, KeepReason::Failed(crate::with_causes(&err)));
                return;
            }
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

    /// Whether a listed session uses `clone`, by its resolved path or any
    /// name a removed session's row gave it, or waits for Delta's clone of
    /// its repository.
    ///
    /// The wait counts on its own because a preparing row names the clone by
    /// the path the clone was located at, not resolved, and only the launch
    /// writes it as the session's `repo_root`: between the clone finishing
    /// and that write, the path checks alone could miss the session that is
    /// about to launch in the clone.
    async fn delta_clone_in_use(&self, clone: &DeltaCloneCandidate) -> crate::Result<bool> {
        for name in std::iter::once(&clone.path).chain(&clone.names) {
            if self.store.dir_used_by_session(name).await? {
                return Ok(true);
            }
        }
        self.store
            .repository_awaited_by_session(&clone.owner, &clone.repo)
            .await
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
fn keep_reason(work: CloneWork) -> KeepReason {
    match work {
        CloneWork::Worktree => KeepReason::WorktreeLeft,
        CloneWork::Uncommitted => KeepReason::Dirty,
        CloneWork::UnpushedCommits => KeepReason::UnpushedCommits,
        CloneWork::Stash => KeepReason::Stash,
    }
}
