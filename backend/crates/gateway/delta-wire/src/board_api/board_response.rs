//! Response for reading one board.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireBoard;

/// Response for `GET /board/board` and `GET /api/sessions/{id}/board`: the
/// board, and the revision of the file it was read from.
///
/// `revision` is a hex digest of the file's bytes, so it changes exactly when
/// the file does, whoever wrote it. The browser endpoint also sends it as the
/// `ETag` header, so a reader that still holds this revision can revalidate
/// with `If-None-Match` and get `304` with no body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardResponse")]
pub struct WireBoardResponse {
    pub board: WireBoard,
    pub revision: String,
}
