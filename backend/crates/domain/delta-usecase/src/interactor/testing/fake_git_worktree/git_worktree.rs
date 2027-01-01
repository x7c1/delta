//! The fake's [`GitWorktree`] methods, answering from the state and scripts
//! its builders set up.

use std::sync::Mutex;

use async_trait::async_trait;

use super::{scripted, CheckedOutWorktree, CreatedWorktree, FakeGitWorktree, FAKE_HEAD_COMMIT};
use crate::error::Result;
use crate::ports::{
    BranchDeletion, CloneWork, GitWorktree, RemoteBranches, WorktreeInspection, WorktreeRemoval,
    WorktreeStartPoint,
};

#[async_trait]
impl GitWorktree for FakeGitWorktree {
    async fn repo_root(&self, path: &str) -> Result<Option<String>> {
        Ok(self
            .repo_roots
            .lock()
            .unwrap()
            .iter()
            .find(|(dir, _)| dir == path)
            .map(|(_, root)| root.clone()))
    }

    async fn current_branch(&self, path: &str) -> Result<Option<String>> {
        if self.fail_current_branch {
            return Err(crate::error::Error::Git("git rev-parse failed".into()));
        }
        Ok(self
            .current_branches
            .lock()
            .unwrap()
            .iter()
            .find(|(dir, _)| dir == path)
            .map(|(_, branch)| branch.clone()))
    }

    async fn default_branch(&self, _repo_root: &str) -> Result<Option<String>> {
        Ok(self.default_branch.lock().unwrap().clone())
    }

    async fn origin_url(&self, path: &str) -> Result<Option<String>> {
        Ok(self
            .origins
            .lock()
            .unwrap()
            .iter()
            .find(|(dir, _)| dir == path)
            .map(|(_, url)| url.clone()))
    }

    async fn fetch_remote_branches(&self, _repo_root: &str) -> Result<RemoteBranches> {
        Ok(RemoteBranches {
            default_branch: self.default_branch.lock().unwrap().clone(),
            branches: self.remote_branches.lock().unwrap().clone(),
        })
    }

    async fn create_worktree(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
        start_point: WorktreeStartPoint,
    ) -> Result<()> {
        if let Some(gate) = &self.gate {
            gate.wait().await;
        }
        if self.fail_create {
            return Err(crate::error::Error::Git("worktree add failed".into()));
        }
        self.created.lock().unwrap().push(CreatedWorktree {
            repo_root: repo_root.to_owned(),
            worktree_path: worktree_path.to_owned(),
            branch: branch.to_owned(),
            start_point,
        });
        Ok(())
    }

    async fn worktree_path_for_branch(
        &self,
        _repo_root: &str,
        branch: &str,
    ) -> Result<Option<String>> {
        if let Some(scripted) = self.next_scripted_lookup(branch) {
            return Ok(scripted);
        }
        Ok(self
            .checked_out_branches
            .lock()
            .unwrap()
            .iter()
            .find(|(name, _)| name == branch)
            .map(|(_, path)| path.clone()))
    }

    async fn add_worktree_checkout(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
    ) -> Result<()> {
        if let Some(gate) = &self.gate {
            gate.wait().await;
        }
        if self.fail_create {
            return Err(crate::error::Error::Git("worktree add failed".into()));
        }
        self.checked_out.lock().unwrap().push(CheckedOutWorktree {
            repo_root: repo_root.to_owned(),
            worktree_path: worktree_path.to_owned(),
            branch: branch.to_owned(),
        });
        if let Some(missing) = &self.workspace_missing_dirs {
            missing.lock().unwrap().retain(|dir| dir != worktree_path);
        }
        Ok(())
    }

    async fn restore_worktree_checkout(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
    ) -> Result<()> {
        self.restored.lock().unwrap().push(worktree_path.to_owned());
        self.add_worktree_checkout(repo_root, worktree_path, branch)
            .await
    }

    async fn has_branch(&self, repo_root: &str, branch: &str) -> Result<bool> {
        self.has_branch_calls
            .lock()
            .unwrap()
            .push((repo_root.to_owned(), branch.to_owned()));
        Ok(!self
            .absent_branches
            .lock()
            .unwrap()
            .iter()
            .any(|absent| absent == branch))
    }

    async fn ensure_dir_trusted(&self, dir: &str) -> Result<()> {
        self.trusted.lock().unwrap().push(dir.to_owned());
        Ok(())
    }

    async fn is_dir_trusted(&self, dir: &str) -> Result<bool> {
        let is_trusted_repo = self
            .repo_roots
            .lock()
            .unwrap()
            .iter()
            .any(|(_, root)| root == dir)
            && !self
                .untrusted_repos
                .lock()
                .unwrap()
                .iter()
                .any(|root| root == dir);
        let has = |list: &Mutex<Vec<String>>| list.lock().unwrap().iter().any(|d| d == dir);
        Ok(is_trusted_repo
            || has(&self.pre_trusted)
            || has(&self.trusted)
            || has(&self.recorded_trust))
    }

    async fn record_dir_trust(&self, dir: &str) -> Result<()> {
        self.recorded_trust.lock().unwrap().push(dir.to_owned());
        Ok(())
    }

    async fn launch_commit(
        &self,
        _repo_root: &str,
        start_point: &WorktreeStartPoint,
    ) -> Result<String> {
        self.launch_commit_calls
            .lock()
            .unwrap()
            .push(start_point.clone());
        Ok(self.start_point_commit(start_point))
    }

    async fn head_commit(&self, dir: &str) -> Result<String> {
        let created = self
            .created
            .lock()
            .unwrap()
            .iter()
            .find(|c| c.worktree_path == dir)
            .map(|c| c.start_point.clone());
        if let Some(start_point) = created {
            return Ok(self.start_point_commit(&start_point));
        }
        let checked_out = self
            .checked_out
            .lock()
            .unwrap()
            .iter()
            .find(|c| c.worktree_path == dir)
            .map(|c| c.branch.clone());
        if let Some(branch) = checked_out {
            return Ok(self.branch_commit(&branch));
        }
        // A worktree the fake did not build (one a branch lookup reports) is
        // on that branch.
        let held = self
            .checked_out_branches
            .lock()
            .unwrap()
            .iter()
            .find(|(_, path)| path == dir)
            .map(|(branch, _)| branch.clone());
        Ok(held.map_or_else(
            || FAKE_HEAD_COMMIT.to_owned(),
            |branch| self.branch_commit(&branch),
        ))
    }

    async fn changed_paths(&self, _repo_root: &str, from: &str, to: &str) -> Result<Vec<String>> {
        let from = self.resolve_rev(from);
        if from == to {
            return Ok(Vec::new());
        }
        Ok(self
            .changes_between(&from, to)
            .into_iter()
            .map(|(path, _)| path)
            .collect())
    }

    async fn file_diff(
        &self,
        _repo_root: &str,
        from: &str,
        to: &str,
        path: &str,
    ) -> Result<String> {
        let from = self.resolve_rev(from);
        if from == to {
            return Ok(String::new());
        }
        Ok(self
            .changes_between(&from, to)
            .into_iter()
            .find(|(p, _)| p == path)
            .map(|(_, diff)| diff)
            .unwrap_or_default())
    }

    async fn merge_base(&self, _repo_root: &str, a: &str, b: &str) -> Result<Option<String>> {
        let (a, b) = (self.resolve_rev(a), self.resolve_rev(b));
        if a == b {
            return Ok(Some(a));
        }
        let unrelated = self.unrelated_commits.lock().unwrap();
        if unrelated.contains(&a) || unrelated.contains(&b) {
            return Ok(None);
        }
        drop(unrelated);
        let scripted = self
            .merge_bases
            .lock()
            .unwrap()
            .iter()
            .find(|scripted| scripted.commit == a)
            .map(|scripted| scripted.base.clone());
        Ok(Some(
            scripted.unwrap_or_else(|| FAKE_HEAD_COMMIT.to_owned()),
        ))
    }

    async fn remove_worktree(&self, repo_root: &str, path: &str) -> Result<WorktreeRemoval> {
        self.journal.record(format!("remove_worktree {path}"));
        self.removed_worktrees
            .lock()
            .unwrap()
            .push((repo_root.to_owned(), path.to_owned()));
        scripted(
            &self.worktree_removal_script,
            path,
            WorktreeRemoval::Removed,
        )
        .into_result("worktree remove")
    }

    async fn delete_branch_if_merged(
        &self,
        repo_root: &str,
        branch: &str,
    ) -> Result<BranchDeletion> {
        self.deleted_branches
            .lock()
            .unwrap()
            .push((repo_root.to_owned(), branch.to_owned()));
        scripted(
            &self.branch_deletion_script,
            branch,
            BranchDeletion::Deleted,
        )
        .into_result("branch -d")
    }

    async fn is_branch_merged(&self, _repo_root: &str, branch: &str) -> Result<Option<bool>> {
        Ok(
            match scripted(
                &self.branch_deletion_script,
                branch,
                BranchDeletion::Deleted,
            )
            .into_result("merge-base --is-ancestor")?
            {
                BranchDeletion::Deleted => Some(true),
                BranchDeletion::KeptUnmerged => Some(false),
                BranchDeletion::Absent => None,
            },
        )
    }

    async fn prune_worktrees(&self, repo_root: &str) -> Result<()> {
        self.pruned.lock().unwrap().push(repo_root.to_owned());
        Ok(())
    }

    async fn forget_dir_trusted(&self, dir: &str) -> Result<()> {
        self.forgotten.lock().unwrap().push(dir.to_owned());
        if self
            .forget_failures
            .lock()
            .unwrap()
            .iter()
            .any(|d| d == dir)
        {
            return Err(crate::error::Error::Git("forget trust failed".into()));
        }
        Ok(())
    }

    async fn inspect_worktree(&self, path: &str) -> Result<Option<WorktreeInspection>> {
        Ok(self
            .inspections
            .lock()
            .unwrap()
            .iter()
            .find(|(p, _)| p == path)
            .map(|(_, inspection)| inspection.clone()))
    }

    async fn force_remove_worktree(&self, repo_root: &str, path: &str) -> Result<()> {
        self.force_removed
            .lock()
            .unwrap()
            .push((repo_root.to_owned(), path.to_owned()));
        Ok(())
    }

    async fn clone_work(&self, path: &str) -> Result<Option<CloneWork>> {
        self.clone_work_calls.lock().unwrap().push(path.to_owned());
        if self
            .clone_worktrees_of(path)
            .any(|wt| !self.worktree_removed(&wt))
        {
            return Ok(Some(CloneWork::Worktree));
        }
        scripted(&self.clone_work_script, path, None).into_result("clone work")
    }

    async fn clone_work_disregarding(
        &self,
        path: &str,
        disregarded: &[String],
    ) -> Result<Option<CloneWork>> {
        self.clone_work_disregarding_calls
            .lock()
            .unwrap()
            .push((path.to_owned(), disregarded.to_vec()));
        let worktree_left = self
            .clone_worktrees_of(path)
            .any(|wt| !disregarded.contains(&wt));
        if worktree_left {
            return Ok(Some(CloneWork::Worktree));
        }
        scripted(&self.clone_work_script, path, None).into_result("clone work")
    }

    async fn has_ignored_files(&self, path: &str) -> Result<bool> {
        scripted(&self.ignored_files_script, path, false).into_result("ignored files")
    }
}
