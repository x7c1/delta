//! A lane as a description of an operation names it.

use super::{Lane, LaneId};

/// A lane as an [`OpDescription`](super::OpDescription) names it: its id and
/// its label at the time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaneMention {
    pub id: LaneId,
    pub label: String,
}

impl LaneMention {
    /// `lane` as a description names it.
    pub(crate) fn of(lane: &Lane) -> LaneMention {
        LaneMention {
            id: lane.id.clone(),
            label: lane.label.clone(),
        }
    }
}
