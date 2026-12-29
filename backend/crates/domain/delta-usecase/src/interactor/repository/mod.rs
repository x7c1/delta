//! Repository-tab use cases: aggregate the session history into recency-ordered
//! repositories, each bundling one or more local clones, for the new-session
//! Repository tab — plus the two commands that maintain that set: registering
//! the clone roots it probes, and cloning a repository into one of them — and
//! resolving `owner/repo` to Delta's own clone of it in Delta's home, and
//! removing such a clone once no session uses it and it holds no work.

mod clone_repository;
mod clone_roots;
mod delta_clone_removal;
mod delta_clones;
mod list_repositories;
mod scan;

pub(in crate::interactor) use clone_repository::CloneJobs;
pub(in crate::interactor) use delta_clones::repos_dir;

#[cfg(test)]
mod tests;
