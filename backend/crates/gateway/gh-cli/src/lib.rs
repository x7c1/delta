//! `gh` CLI-backed [`delta_usecase::GhCli`] implementation.
//!
//! [`Gh`] spawns the `gh` binary to back the new-session PR tab: an
//! authenticated GitHub PR search per lens, issued as `gh api graphql`
//! rather than the `gh search prs` subcommand (`gh.rs` documents why),
//! the new-session Repository tab's queries — the account's recent
//! repositories, a search among them and one looked up by name, each a
//! `gh api graphql` query too (see `repositories.rs`) — a `gh repo clone` of
//! a repository (reporting git's progress as it goes), the default branch of
//! a repository, plus a
//! process-cached availability check for the gateway's "is gh usable
//! here at all?" gate.
//! All shell-outs are isolated to this crate so the use-case layer never
//! depends on a subprocess being present.

mod clone_progress;
mod error;
mod gh;
mod parse;
mod repositories;

pub use error::{Error, Result};
pub use gh::Gh;
