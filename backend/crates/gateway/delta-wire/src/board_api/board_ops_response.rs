//! Response for `POST /board/board/ops`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireBoard, WireBoardApplied};

/// Response for `POST /board/board/ops`: the board as written, what each
/// operation of the batch did, in the order of the batch, and the revision of
/// the file as written (see [`super::WireBoardResponse`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardOpsResponse")]
pub struct WireBoardOpsResponse {
    pub board: WireBoard,
    pub applied: Vec<WireBoardApplied>,
    pub revision: String,
}
