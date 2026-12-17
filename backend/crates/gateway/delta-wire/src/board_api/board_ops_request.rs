//! Request body for `POST /board/board/ops`.

use serde::Deserialize;
use ts_rs::TS;

use super::WireBoardOp;

/// Request body for `POST /board/board/ops`: a batch of operations applied
/// atomically, in order. Unknown fields are refused.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(rename = "BoardOpsRequest")]
pub struct WireBoardOpsRequest {
    pub ops: Vec<WireBoardOp>,
}
