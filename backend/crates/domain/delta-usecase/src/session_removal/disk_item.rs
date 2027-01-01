//! A piece of disk state Delta created: for a session, or in its home.

use std::fmt;

/// One thing on disk a removal considered, and may therefore clean up:
/// something Delta created for a session (what removing the session
/// considers), or one of Delta's own clones (what erasing everything, or
/// removing the clone from Settings → Storage, considers — never removing a
/// session).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DiskItem {
    /// The git worktree at this path.
    Worktree(String),
    /// The local git branch of this name.
    Branch(String),
    /// The `projects.<path>` entry Delta seeded for this path in Claude Code's
    /// user config (`~/.claude.json`).
    TrustEntry(String),
    /// Delta's own clone of a repository at this path, under Delta's home
    /// (`<home>/repos/<owner>/<repo>`).
    Clone(String),
}

impl fmt::Display for DiskItem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Worktree(path) => write!(f, "worktree {path}"),
            Self::Branch(name) => write!(f, "branch {name}"),
            Self::TrustEntry(path) => write!(f, "trust entry for {path}"),
            Self::Clone(path) => write!(f, "clone {path}"),
        }
    }
}
