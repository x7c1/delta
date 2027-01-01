//! Whether one of Delta's clones holds work: a worktree made from it,
//! uncommitted changes, commits on no remote, or a stash.

use delta_usecase::CloneWork;

use super::inspection::same_dir;
use super::{command_error, Git};
use crate::error::Error;

/// The `git worktree list --porcelain` line that opens each worktree's
/// stanza; the first stanza is the clone's own working tree.
const WORKTREE_LINE_PREFIX: &str = "worktree ";

impl Git {
    /// The first work found in the clone at `path`, or `None` when it holds
    /// none, leaving out a linked worktree at any of the `disregarded` paths
    /// (see [`delta_usecase::GitWorktree::clone_work`] and
    /// [`delta_usecase::GitWorktree::clone_work_disregarding`]).
    pub(super) async fn work_in_clone(
        &self,
        path: &str,
        disregarded: &[String],
    ) -> Result<Option<CloneWork>, Error> {
        // `git -C` walks up from a directory that is not a repository of its
        // own, so a clone whose `.git` went missing would answer for whatever
        // repository encloses it. Refuse anything that is not its own top.
        let toplevel = self.output(path, &["rev-parse", "--show-toplevel"]).await?;
        if !toplevel.status.success() {
            return Err(command_error("rev-parse --show-toplevel", &toplevel));
        }
        let top = String::from_utf8_lossy(&toplevel.stdout).trim().to_owned();
        if !same_dir(&top, path).await {
            return Err(Error::NotRepositoryTop {
                path: path.to_owned(),
                top,
            });
        }
        self.run(path, "worktree prune", &["worktree", "prune"])
            .await?;
        let listing = self
            .stdout_of(path, "worktree list", &["worktree", "list", "--porcelain"])
            .await?;
        // The first stanza is the clone's own working tree; every later one
        // is a worktree made from it.
        let linked = listing
            .lines()
            .filter_map(|line| line.strip_prefix(WORKTREE_LINE_PREFIX))
            .skip(1);
        for worktree in linked {
            if !is_disregarded(worktree, disregarded).await {
                return Ok(Some(CloneWork::Worktree));
            }
        }
        let checks: [(CloneWork, &str, &[&str]); 3] = [
            (CloneWork::Uncommitted, "status", &["status", "--porcelain"]),
            (
                CloneWork::UnpushedCommits,
                "rev-list",
                &["rev-list", "--branches", "--not", "--remotes"],
            ),
            (CloneWork::Stash, "stash list", &["stash", "list"]),
        ];
        for (work, label, args) in checks {
            if !self.stdout_of(path, label, args).await?.trim().is_empty() {
                return Ok(Some(work));
            }
        }
        Ok(None)
    }

    /// Whether the clone at `path` holds files git ignores (see
    /// [`delta_usecase::GitWorktree::has_ignored_files`]). `--directory`
    /// lists an ignored directory once instead of every file in it, so a
    /// large `target/` or `node_modules/` costs one line.
    pub(super) async fn ignored_files_in(&self, path: &str) -> Result<bool, Error> {
        let listing = self
            .stdout_of(
                path,
                "ls-files --ignored",
                &[
                    "ls-files",
                    "--others",
                    "--ignored",
                    "--exclude-standard",
                    "--directory",
                ],
            )
            .await?;
        Ok(!listing.trim().is_empty())
    }

    /// The standard output of `git -C <repo> <args>`, erroring on a non-zero
    /// exit with git's stderr surfaced.
    async fn stdout_of(&self, repo: &str, label: &str, args: &[&str]) -> Result<String, Error> {
        let output = self.output(repo, args).await?;
        if !output.status.success() {
            return Err(command_error(label, &output));
        }
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }
}

/// Whether the linked worktree git listed at `worktree` is one of the
/// `disregarded` paths, compared once symlinks are resolved. A path that no
/// longer resolves (gone since the prune) matches only when written the same.
async fn is_disregarded(worktree: &str, disregarded: &[String]) -> bool {
    for path in disregarded {
        if path == worktree || same_dir(path, worktree).await {
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use delta_usecase::{CloneWork, GitWorktree};

    use crate::git::testing::{git_ok, init_repo_with_commit};
    use crate::git::Git;

    /// A bare "remote" and a clone of it whose `main` is pushed, so the clone
    /// starts holding no work.
    async fn pushed_clone(remote: &tempfile::TempDir, clone: &tempfile::TempDir) -> String {
        let seed = tempfile::tempdir().unwrap();
        init_repo_with_commit(seed.path()).await;
        let remote_path = remote.path().to_str().unwrap();
        git_ok(remote_path, &["init", "-q", "--bare", "-b", "main"]).await;
        let seed_path = seed.path().to_str().unwrap();
        git_ok(seed_path, &["push", "-q", remote_path, "main"]).await;
        let clone_path = clone.path().join("repo").to_string_lossy().into_owned();
        git_ok(
            clone.path().to_str().unwrap(),
            &["clone", "-q", remote_path, &clone_path],
        )
        .await;
        git_ok(&clone_path, &["config", "user.email", "test@example.com"]).await;
        git_ok(&clone_path, &["config", "user.name", "Test"]).await;
        clone_path
    }

    async fn work(path: &str) -> Option<CloneWork> {
        Git::new(Vec::new()).clone_work(path).await.unwrap()
    }

    #[tokio::test]
    async fn a_pushed_clean_clone_holds_no_work() {
        let (remote, clone) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = pushed_clone(&remote, &clone).await;

        assert_eq!(work(&path).await, None);
    }

    #[tokio::test]
    async fn an_untracked_file_is_uncommitted_work() {
        let (remote, clone) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = pushed_clone(&remote, &clone).await;
        std::fs::write(std::path::Path::new(&path).join("notes.txt"), "work").unwrap();

        assert_eq!(work(&path).await, Some(CloneWork::Uncommitted));
    }

    #[tokio::test]
    async fn a_commit_on_no_remote_is_unpushed_work() {
        let (remote, clone) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = pushed_clone(&remote, &clone).await;
        git_ok(&path, &["switch", "-q", "-c", "feature"]).await;
        git_ok(&path, &["commit", "-q", "--allow-empty", "-m", "local"]).await;

        assert_eq!(work(&path).await, Some(CloneWork::UnpushedCommits));
    }

    #[tokio::test]
    async fn a_stash_is_work() {
        let (remote, clone) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = pushed_clone(&remote, &clone).await;
        std::fs::write(std::path::Path::new(&path).join("notes.txt"), "work").unwrap();
        git_ok(&path, &["stash", "push", "-q", "--include-untracked"]).await;

        assert_eq!(work(&path).await, Some(CloneWork::Stash));
    }

    #[tokio::test]
    async fn a_worktree_left_is_work_and_a_vanished_one_is_pruned_first() {
        let (remote, clone) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = pushed_clone(&remote, &clone).await;
        let worktrees = tempfile::tempdir().unwrap();
        let wt = worktrees.path().join("wt").to_string_lossy().into_owned();
        git_ok(&path, &["worktree", "add", "-q", "--detach", &wt]).await;

        assert_eq!(work(&path).await, Some(CloneWork::Worktree));

        std::fs::remove_dir_all(&wt).unwrap();
        assert_eq!(work(&path).await, None, "the vanished worktree is pruned");
    }

    #[tokio::test]
    async fn a_disregarded_worktree_is_no_work_and_an_undisregarded_one_still_is() {
        let (remote, clone) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = pushed_clone(&remote, &clone).await;
        let worktrees = tempfile::tempdir().unwrap();
        let (gone, kept) = (
            worktrees.path().join("gone").to_string_lossy().into_owned(),
            worktrees.path().join("kept").to_string_lossy().into_owned(),
        );
        for wt in [&gone, &kept] {
            git_ok(&path, &["worktree", "add", "-q", "--detach", wt]).await;
        }
        let git = Git::new(Vec::new());
        let disregarding = |paths: Vec<String>| {
            let (git, path) = (&git, path.clone());
            async move { git.clone_work_disregarding(&path, &paths).await.unwrap() }
        };

        assert_eq!(
            disregarding(vec![gone.clone()]).await,
            Some(CloneWork::Worktree),
            "the worktree not disregarded still counts"
        );
        assert_eq!(
            disregarding(vec![gone.clone(), kept.clone()]).await,
            None,
            "with both disregarded, the clone holds no work"
        );
        assert_eq!(
            work(&path).await,
            Some(CloneWork::Worktree),
            "disregarding changed nothing: both worktrees are still registered"
        );
        assert!(std::path::Path::new(&gone).is_dir() && std::path::Path::new(&kept).is_dir());
    }

    #[tokio::test]
    async fn disregarding_a_worktree_still_finds_the_clone_s_other_work() {
        let (remote, clone) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = pushed_clone(&remote, &clone).await;
        let worktrees = tempfile::tempdir().unwrap();
        let wt = worktrees.path().join("wt").to_string_lossy().into_owned();
        git_ok(&path, &["worktree", "add", "-q", "--detach", &wt]).await;
        std::fs::write(std::path::Path::new(&path).join("notes.txt"), "work").unwrap();

        let answer = Git::new(Vec::new())
            .clone_work_disregarding(&path, &[wt])
            .await
            .unwrap();

        assert_eq!(answer, Some(CloneWork::Uncommitted));
    }

    #[tokio::test]
    async fn ignored_files_are_found_only_when_there_are_some() {
        let (remote, clone) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = pushed_clone(&remote, &clone).await;
        let git = Git::new(Vec::new());
        let root = std::path::Path::new(&path);

        assert!(!git.has_ignored_files(&path).await.unwrap());

        std::fs::write(root.join(".git/info/exclude"), "target/\n").unwrap();
        std::fs::create_dir_all(root.join("target/debug")).unwrap();
        std::fs::write(root.join("target/debug/build.log"), "built").unwrap();

        assert!(git.has_ignored_files(&path).await.unwrap());
        assert_eq!(
            work(&path).await,
            None,
            "ignored files are no work, which is why they are asked about separately"
        );
    }

    #[tokio::test]
    async fn a_directory_that_is_not_the_top_of_a_repository_is_an_error() {
        let repo = tempfile::tempdir().unwrap();
        init_repo_with_commit(repo.path()).await;
        let nested = repo.path().join("sub");
        std::fs::create_dir(&nested).unwrap();
        let plain = tempfile::tempdir().unwrap();
        let git = Git::new(Vec::new());

        assert!(git.clone_work(nested.to_str().unwrap()).await.is_err());
        assert!(git
            .clone_work(plain.path().to_str().unwrap())
            .await
            .is_err());
    }
}
