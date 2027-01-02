//! Repository-tab use cases: aggregate the session history into recency-ordered
//! repositories, each bundling one or more local clones, for the new-session
//! Repository tab — plus registering the clone roots it probes — and resolving
//! `owner/repo` to Delta's own clone of it in Delta's home, cloning it there
//! for the sessions that wait for it, and removing such a clone when no
//! session uses it and it holds no work (which only erasing everything and the
//! Storage removal do).

mod clone_job;
mod clone_roots;
mod delta_clone_removal;
mod delta_clones;
mod list_repositories;
mod scan;

pub(in crate::interactor) use clone_job::CloneJobs;
pub(in crate::interactor) use delta_clone_removal::keep_reason as clone_keep_reason;
pub(in crate::interactor) use delta_clone_removal::DeltaCloneSession;
pub(in crate::interactor) use delta_clones::repos_dir;

#[cfg(test)]
mod tests;
