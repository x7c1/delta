//! Delta's own clones: the repositories Delta keeps under its home, at
//! `<home>/repos/<owner>/<repo>`, which the user works on through worktrees
//! made from them rather than in the clones themselves.
//!
//! The Repository tab lists them beside the clone roots' children
//! ([`scan_delta_home_repos`](super::scan::scan_delta_home_repos)), and
//! [`InteractorCore::locate_delta_clone`] resolves `owner/repo` to the clone of
//! that repository, or to the path a new clone would take.

use std::path::Path;

use crate::delta_clone::DeltaClone;
use crate::error::{Error, Result};
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};

/// The directory under Delta's home that holds its clones.
const REPOS_DIR: &str = "repos";

/// The directory of Delta's clones under Delta's home `home`:
/// `<home>/repos`.
pub(in crate::interactor) fn repos_dir(home: &str) -> String {
    join(home, REPOS_DIR)
}

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Where Delta's clone of `owner/repo` is: `<home>/repos/<owner>/<repo>`,
    /// and whether a clone is already there.
    ///
    /// GitHub names are case-insensitive, so an existing owner or repository
    /// directory whose name differs from the one given only in case is the
    /// one returned (`X7C1/Delta` finds `x7c1/delta`); otherwise the path
    /// takes the case given. Creates nothing on disk.
    ///
    /// Refused with [`Error::InvalidRepositoryRef`] before anything is read
    /// when `owner` or `repo` is not a GitHub name ([`check_github_name`]), so
    /// a crafted name cannot reach outside `repos/`. A path that exists but is
    /// not a git workspace is [`Error::DeltaCloneNotAGitWorkspace`], not a
    /// clone. Without a home ([`Interactor::with_delta_home`] never called)
    /// there is nowhere to resolve to: [`Error::Internal`].
    ///
    /// [`Interactor::with_delta_home`]: crate::Interactor::with_delta_home
    pub async fn locate_delta_clone(&self, owner: &str, repo: &str) -> Result<DeltaClone> {
        check_github_name(owner)?;
        check_github_name(repo)?;
        let Some(home) = &self.delta_home else {
            return Err(Error::Internal(
                "Delta's home is not configured, so its clones cannot be located".to_owned(),
            ));
        };
        let repos = repos_dir(home);
        let owner_dir = match entry_named(&repos, owner).await? {
            Some(found) => {
                let path = join(&repos, &found);
                if !is_dir(&path).await {
                    return Err(Error::DeltaCloneNotAGitWorkspace(path));
                }
                path
            }
            None => join(&repos, owner),
        };
        let Some(found) = entry_named(&owner_dir, repo).await? else {
            return Ok(DeltaClone {
                path: join(&owner_dir, repo),
                cloned: false,
            });
        };
        let path = join(&owner_dir, &found);
        if tokio::fs::metadata(join(&path, ".git")).await.is_err() {
            return Err(Error::DeltaCloneNotAGitWorkspace(path));
        }
        Ok(DeltaClone { path, cloned: true })
    }

    /// Whether the repository root `repo_root` (canonical, as git reports a
    /// working tree's top) is one of Delta's own clones: exactly
    /// `<repos>/<owner>/<repo>` under Delta's home's `repos/`, resolved the
    /// way a launch resolves directories, neither name dot-named. `false`
    /// without a home, or when its `repos/` does not exist.
    ///
    /// What decides which launch-trust rule a worktree launch is under (see
    /// the `launch_trust` lifecycle module).
    pub(in crate::interactor) async fn is_delta_clone_root(&self, repo_root: &str) -> bool {
        let Some(home) = &self.delta_home else {
            return false;
        };
        let Ok(repos) = self.workspace.resolve_existing_dir(&repos_dir(home)).await else {
            return false;
        };
        Path::new(repo_root)
            .strip_prefix(&repos)
            .is_ok_and(is_owner_and_repo)
    }

    /// The path Claude Code's trust for Delta's clone at `path` is recorded
    /// and read under, whether or not the clone is there yet: the path as a
    /// launch resolves it (the form git reports the clone's top in, which the
    /// launch reads trust under, and the clone removal forgets it under).
    ///
    /// Before the clone exists, its nearest existing ancestor is resolved and
    /// the rest of the path appended to it.
    pub(in crate::interactor) async fn delta_clone_trust_path(&self, path: &str) -> String {
        let path = Path::new(path);
        for ancestor in path.ancestors() {
            let Some(dir) = ancestor.to_str() else {
                continue;
            };
            if let Ok(resolved) = self.workspace.resolve_existing_dir(dir).await {
                let rest = path.strip_prefix(ancestor).unwrap_or(Path::new(""));
                return if rest.as_os_str().is_empty() {
                    resolved
                } else {
                    Path::new(&resolved)
                        .join(rest)
                        .to_string_lossy()
                        .into_owned()
                };
            }
        }
        path.to_string_lossy().into_owned()
    }
}

/// Whether `rest`, a path relative to Delta's `repos/`, is `<owner>/<repo>`
/// with neither name dot-named (a dot-named one is a clone still being
/// assembled).
pub(super) fn is_owner_and_repo(rest: &Path) -> bool {
    let names: Vec<_> = rest.components().collect();
    names.len() == 2
        && names.iter().all(|name| match name {
            std::path::Component::Normal(name) => !name.to_string_lossy().starts_with('.'),
            _ => false,
        })
}

/// The name of the entry in `dir` called `name`, ignoring ASCII case: `name`
/// itself when an entry by that exact name exists, else the first entry whose
/// name differs from it only in case. `None` when there is none, or `dir`
/// does not exist; any other failure to read `dir` is an error.
async fn entry_named(dir: &str, name: &str) -> Result<Option<String>> {
    let exact = join(dir, name);
    if tokio::fs::symlink_metadata(&exact).await.is_ok() {
        return Ok(Some(name.to_owned()));
    }
    let mut read = match tokio::fs::read_dir(dir).await {
        Ok(read) => read,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(read_error(dir, &err)),
    };
    while let Some(entry) = read
        .next_entry()
        .await
        .map_err(|err| read_error(dir, &err))?
    {
        let entry_name = entry.file_name().to_string_lossy().into_owned();
        if entry_name.eq_ignore_ascii_case(name) {
            return Ok(Some(entry_name));
        }
    }
    Ok(None)
}

fn read_error(dir: &str, err: &std::io::Error) -> Error {
    Error::Workspace(format!("could not read {dir}: {err}"))
}

async fn is_dir(path: &str) -> bool {
    tokio::fs::metadata(path)
        .await
        .is_ok_and(|meta| meta.is_dir())
}

/// Reject `name` unless it is a GitHub owner or repository name: non-empty,
/// only ASCII letters, digits, `.`, `_` and `-`, and not starting with `.` or
/// `-`.
///
/// The name becomes one component of a path under `repos/`, so a `/`, a `..`,
/// or anything else outside that set could reach outside it; a leading dot is
/// also the mark of a clone still being assembled, which the scan ignores.
/// A leading `-` is refused, as `clone_repository` refuses it, because cloning
/// the repository passes the slug to `gh repo clone` as a positional argument,
/// where it could be parsed as an option.
fn check_github_name(name: &str) -> Result<()> {
    let valid = !name.is_empty()
        && !name.starts_with('.')
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if valid {
        Ok(())
    } else {
        Err(Error::InvalidRepositoryRef(name.to_owned()))
    }
}

/// Join `segment` onto `dir` as one path component.
fn join(dir: &str, segment: &str) -> String {
    Path::new(dir).join(segment).to_string_lossy().into_owned()
}

#[cfg(test)]
mod tests;
