//! Which kind of id a board error is about.

use std::fmt;

/// Which kind of id a [`BoardError`](super::BoardError) is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IdKind {
    Board,
    Node,
    Edge,
}

impl fmt::Display for IdKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            IdKind::Board => "board",
            IdKind::Node => "node",
            IdKind::Edge => "edge",
        })
    }
}
