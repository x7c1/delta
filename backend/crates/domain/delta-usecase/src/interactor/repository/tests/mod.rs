//! Tests for the `list_repositories` interactor.
//!
//! Use the fake store + fake `GitWorktree` to script `(origin URL, sessions)`
//! and assert the aggregated Repository tree round-trips correctly.

mod clone_roots;
mod dedup_and_limits;
mod delta_home;
mod session_history;
mod support;
