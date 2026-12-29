//! The stored form of a recorded board operation (`board_change.op`).

use delta_model::OpDescription;

mod edge_record;
use edge_record::EdgeRecord;

mod group_change_record;
use group_change_record::GroupChangeRecord;

mod group_record;
use group_record::GroupRecord;

mod lane_change_record;
use lane_change_record::LaneChangeRecord;

mod lane_move_record;
use lane_move_record::LaneMoveRecord;

mod lane_record;
use lane_record::LaneRecord;

mod node_record;
use node_record::NodeRecord;

mod note_record;
use note_record::NoteRecord;

mod op_record;
use op_record::OpRecord;

/// The `board_change.op` column value of `op`.
pub(crate) fn encode_op(op: &OpDescription) -> Result<String, serde_json::Error> {
    serde_json::to_string(&OpRecord::from(op))
}

/// An `op` column value read back.
pub(crate) fn decode_op(json: &str) -> Result<OpDescription, serde_json::Error> {
    serde_json::from_str::<OpRecord>(json).map(OpDescription::from)
}

#[cfg(test)]
mod tests;
