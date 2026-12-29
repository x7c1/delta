//! Git-clone scanning: depth 1 for registered clone roots, depth 2 for the
//! `repos/` directory of Delta's home.
//!
//! `<dir>/.git` (file or dir) is the whole test for "this directory is a git
//! clone". No recursion beyond the fixed depth, no `git fetch` /
//! `git rev-parse` spawns, so the scans stay cheap enough to run on every
//! `GET /api/repositories`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use super::clone_repository::is_clone_in_progress;

/// One clone discovered under a clone root.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct ScannedClone {
    /// Absolute path of the child directory (the clone's working tree root).
    pub path: String,
}

/// Scan `root` for direct-child git clones.
///
/// Reads `<root>` once (depth 1) and returns each immediate child whose
/// `<child>/.git` exists — as a directory (normal clone) or a regular file
/// (linked worktree / submodule). The `.git` stat follows symlinks, since a
/// linked worktree's pointer file is the whole signal.
///
/// A missing or unreadable `root` is logged at `warn` and yields an empty
/// vector — a clone root the user has since removed should not fail the
/// repository list. Symlink loops are guarded by canonicalising the root and
/// each child before recording it: a child whose canonical path repeats one
/// already visited within this scan is skipped.
pub(super) async fn scan_one_root(root: &str) -> Vec<ScannedClone> {
    // Canonicalise the root once so a symlink that points back at it from a
    // child is detected by canonical-path equality. A canonicalisation failure
    // is the "root path no longer exists" case — warn and bail.
    let canonical_root = match tokio::fs::canonicalize(root).await {
        Ok(path) => path,
        Err(err) => {
            tracing::warn!(root, error = %err, "clone root could not be resolved");
            return Vec::new();
        }
    };

    let mut read = match tokio::fs::read_dir(&canonical_root).await {
        Ok(read) => read,
        Err(err) => {
            tracing::warn!(root, error = %err, "clone root could not be read");
            return Vec::new();
        }
    };

    let mut visited: HashSet<PathBuf> = HashSet::new();
    visited.insert(canonical_root.clone());

    let mut out = Vec::new();
    loop {
        let entry = match read.next_entry().await {
            Ok(Some(entry)) => entry,
            Ok(None) => break,
            Err(err) => {
                tracing::warn!(root, error = %err, "repository scan entry could not be read");
                break;
            }
        };
        let child_path = entry.path();
        let child_canonical = match tokio::fs::canonicalize(&child_path).await {
            Ok(path) => path,
            // A child that cannot be canonicalised (broken symlink, raced
            // delete) is simply not a clone we can register; skip it silently.
            Err(_) => continue,
        };
        // Loop guard: a symlink in `<root>` that points back at the root
        // itself, or at another already-recorded child, would otherwise be
        // recorded as a clone. Since we never recurse below depth 1 there is
        // no deeper traversal to break, but recording a duplicate would still
        // surface a phantom clone in the result.
        if !visited.insert(child_canonical.clone()) {
            continue;
        }
        // A clone Delta is still assembling here has its `.git` before it is
        // finished; it is listed once it is renamed into place.
        if is_clone_in_progress(&entry.file_name().to_string_lossy()) {
            continue;
        }
        if has_git_marker(&child_canonical).await {
            out.push(ScannedClone {
                path: child_canonical.to_string_lossy().into_owned(),
            });
        }
    }
    out
}

/// Scan the `repos/` directory of Delta's home (`repos_dir`) for Delta's own
/// clones, laid out as `<repos_dir>/<owner>/<repo>`.
///
/// Reads two levels — the owners, then each owner's repositories — and returns
/// each `<owner>/<repo>` whose `.git` exists, canonicalised like
/// [`scan_one_root`]'s results so the two de-duplicate by path. Clones in
/// progress ([`is_clone_in_progress`]) are ignored at both levels: they must
/// not be listed before they are finished. A name that merely starts with a
/// dot (an organization's `.github`) is a finished clone like any other.
///
/// A missing `repos_dir` is the normal state before Delta has cloned anything
/// and yields an empty vector silently; any other failure to read it, or to
/// read an owner's directory, is logged at `warn` and skips what could not be
/// read.
pub(super) async fn scan_delta_home_repos(repos_dir: &str) -> Vec<ScannedClone> {
    let canonical_dir = match tokio::fs::canonicalize(repos_dir).await {
        Ok(path) => path,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(err) => {
            tracing::warn!(repos_dir, error = %err, "Delta's clone directory could not be resolved");
            return Vec::new();
        }
    };
    let mut visited: HashSet<PathBuf> = HashSet::new();
    visited.insert(canonical_dir.clone());
    let mut out = Vec::new();
    for owner in finished_children(&canonical_dir, &mut visited).await {
        for repo in finished_children(&owner, &mut visited).await {
            if has_git_marker(&repo).await {
                out.push(ScannedClone {
                    path: repo.to_string_lossy().into_owned(),
                });
            }
        }
    }
    out
}

/// The canonical paths of `dir`'s child directories that are not clones in
/// progress, skipping any already in `visited` (a symlink back to a directory this
/// scan has seen) and recording the rest there. An unreadable `dir` is logged
/// at `warn` and has no children.
async fn finished_children(dir: &Path, visited: &mut HashSet<PathBuf>) -> Vec<PathBuf> {
    let mut read = match tokio::fs::read_dir(dir).await {
        Ok(read) => read,
        Err(err) => {
            tracing::warn!(dir = %dir.display(), error = %err, "directory of Delta's clones could not be read");
            return Vec::new();
        }
    };
    let mut out = Vec::new();
    loop {
        let entry = match read.next_entry().await {
            Ok(Some(entry)) => entry,
            Ok(None) => break,
            Err(err) => {
                tracing::warn!(dir = %dir.display(), error = %err, "directory entry of Delta's clones could not be read");
                break;
            }
        };
        if is_clone_in_progress(&entry.file_name().to_string_lossy()) {
            continue;
        }
        // A child that cannot be canonicalised (broken symlink, raced delete)
        // holds no clone we can list.
        let Ok(canonical) = tokio::fs::canonicalize(entry.path()).await else {
            continue;
        };
        let is_dir = tokio::fs::metadata(&canonical)
            .await
            .is_ok_and(|meta| meta.is_dir());
        if is_dir && visited.insert(canonical.clone()) {
            out.push(canonical);
        }
    }
    out
}

/// Whether `dir/.git` exists as either a directory or a regular file.
///
/// A normal clone has `.git` as a directory; a linked worktree (`git worktree
/// add`) or a submodule has `.git` as a regular file containing the pointer
/// `gitdir: ...`. Either counts as "this is a git workspace" for the
/// Repository tab.
async fn has_git_marker(dir: &Path) -> bool {
    tokio::fs::metadata(dir.join(".git")).await.is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    /// Build an empty git-style child (a directory containing a `.git` dir),
    /// returning its absolute path.
    fn make_clone(parent: &Path, name: &str) -> String {
        let child = parent.join(name);
        std::fs::create_dir(&child).unwrap();
        std::fs::create_dir(child.join(".git")).unwrap();
        child.to_string_lossy().into_owned()
    }

    #[tokio::test]
    async fn mixed_children_only_git_dirs_are_returned() {
        let tmp = tempfile::tempdir().unwrap();
        let _ = make_clone(tmp.path(), "alpha");
        // A plain non-git child.
        std::fs::create_dir(tmp.path().join("beta")).unwrap();
        let _ = make_clone(tmp.path(), "gamma");

        let mut found: Vec<String> = scan_one_root(tmp.path().to_str().unwrap())
            .await
            .into_iter()
            .map(|c| c.path)
            .collect();
        found.sort();

        let canonical = tokio::fs::canonicalize(tmp.path()).await.unwrap();
        let mut expected = vec![
            canonical.join("alpha").to_string_lossy().into_owned(),
            canonical.join("gamma").to_string_lossy().into_owned(),
        ];
        expected.sort();
        assert_eq!(found, expected);
    }

    #[tokio::test]
    async fn dot_git_as_a_file_is_recognised_as_a_clone() {
        // A linked worktree's `.git` is a regular file containing a `gitdir:`
        // pointer rather than a directory; it still counts as a git workspace.
        let tmp = tempfile::tempdir().unwrap();
        let child = tmp.path().join("linked");
        std::fs::create_dir(&child).unwrap();
        std::fs::write(child.join(".git"), "gitdir: /elsewhere\n").unwrap();

        let found = scan_one_root(tmp.path().to_str().unwrap()).await;
        assert_eq!(found.len(), 1);
        let canonical_child = tokio::fs::canonicalize(&child).await.unwrap();
        assert_eq!(found[0].path, canonical_child.to_string_lossy());
    }

    #[tokio::test]
    async fn a_clone_in_progress_under_a_clone_root_is_not_listed() {
        let tmp = tempfile::tempdir().unwrap();
        let _ = make_clone(tmp.path(), "delta");
        let _ = make_clone(tmp.path(), ".delta-clone+coffret");
        let _ = make_clone(tmp.path(), ".delta-clone-tmp-coffret");

        let found = scan_one_root(tmp.path().to_str().unwrap()).await;

        let canonical = tokio::fs::canonicalize(tmp.path()).await.unwrap();
        assert_eq!(
            found,
            vec![ScannedClone {
                path: canonical.join("delta").to_string_lossy().into_owned()
            }]
        );
    }

    #[tokio::test]
    async fn missing_root_yields_empty_without_failing() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = tmp.path().join("nope");
        let found = scan_one_root(missing.to_str().unwrap()).await;
        assert!(found.is_empty(), "missing root path scans empty");
    }

    #[tokio::test]
    async fn delta_home_repos_are_found_two_levels_down_skipping_clones_in_progress() {
        let tmp = tempfile::tempdir().unwrap();
        let owner = tmp.path().join("x7c1");
        std::fs::create_dir(&owner).unwrap();
        let _ = make_clone(&owner, "delta");
        let _ = make_clone(&owner, ".github");
        // A clone still being assembled, and one an earlier version left
        // under its old marker.
        let _ = make_clone(&owner, ".delta-clone+coffret");
        let _ = make_clone(&owner, ".delta-clone-tmp-coffret");
        // A directory with no `.git`, and a clone directly under `repos/`.
        std::fs::create_dir(owner.join("plain")).unwrap();
        let _ = make_clone(tmp.path(), "toplevel");

        let mut found: Vec<String> = scan_delta_home_repos(tmp.path().to_str().unwrap())
            .await
            .into_iter()
            .map(|c| c.path)
            .collect();
        found.sort();

        let canonical = tokio::fs::canonicalize(&owner).await.unwrap();
        assert_eq!(
            found,
            vec![
                canonical.join(".github").to_string_lossy().into_owned(),
                canonical.join("delta").to_string_lossy().into_owned(),
            ]
        );
    }

    #[tokio::test]
    async fn a_missing_delta_home_repos_directory_yields_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let found = scan_delta_home_repos(tmp.path().join("repos").to_str().unwrap()).await;
        assert!(found.is_empty());
    }

    #[tokio::test]
    async fn symlink_loop_to_self_does_not_duplicate() {
        // A symlink inside the root that points back at the root would
        // otherwise surface as a phantom "child" whose `.git` is whatever the
        // root happens to contain. The visited-canonical-path guard skips it.
        let tmp = tempfile::tempdir().unwrap();
        let canonical_root = tokio::fs::canonicalize(tmp.path()).await.unwrap();
        let _ = make_clone(tmp.path(), "real");
        symlink(&canonical_root, tmp.path().join("loop")).unwrap();

        let found = scan_one_root(tmp.path().to_str().unwrap()).await;
        assert_eq!(found.len(), 1, "the self-loop child is skipped");
        assert_eq!(found[0].path, canonical_root.join("real").to_string_lossy());
    }
}
