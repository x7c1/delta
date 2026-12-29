//! Use-case tests for the routed surface that has no area of its own:
//! erasing everything Delta left on the machine.

mod erase_everything_closes_then_kills_the_server_then_removes_and_keeps_work;
mod erase_everything_keeps_a_worktree_base_that_is_not_empty;
mod erase_everything_removes_clean_delta_clones_and_keeps_the_rest;
mod erase_everything_settles_a_worktree_two_sessions_shared;
mod support;
mod the_erase_preview_lists_delta_clones_as_the_erase_settles_them;
