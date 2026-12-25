//! A lane as a description of an operation names it.

use super::LaneId;

/// A lane as an [`OpDescription`](super::OpDescription) names it: its id and
/// its label at the time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaneMention {
    pub id: LaneId,
    pub label: String,
}
