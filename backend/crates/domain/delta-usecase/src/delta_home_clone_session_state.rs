//! Where a session that keeps one of Delta's clones stands, as Settings →
//! Storage marks it.

/// Where a session that uses one of Delta's clones stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeltaHomeCloneSessionState {
    /// It has a live pane, or its launch is in flight.
    Open,
    /// It has no live pane; it still keeps the clone, since it can be
    /// resumed there.
    Closed,
    /// It is preparing: it waits for Delta to clone the repository, or for
    /// its launch to start in the clone just made.
    Waiting,
}
