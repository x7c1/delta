//! Repository-tab use cases: aggregate the session history into recency-ordered
//! repositories, each bundling one or more local clones, for the new-session
//! Repository tab — plus the two commands that maintain that set: registering
//! the clone roots it probes, and cloning a repository into one of them — and
//! resolving `owner/repo` to Delta's own clone of it in Delta's home.

mod clone_repository;
mod clone_roots;
mod delta_clones;
mod list_repositories;
mod scan;

pub(in crate::interactor) use clone_repository::CloneJobs;

#[cfg(test)]
mod tests;
