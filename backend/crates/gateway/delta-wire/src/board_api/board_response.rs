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
///
/// `unread_changes` is answered to the agent only (`GET /board/board`): how
/// many operations a person made on the board since the session last read
/// its changes (`GET /board/board/changes`), counted up to one more than
/// `FIRST_READ_BOARD_CHANGES` and no further, since a first read of the
/// changes shows no more than that;
/// `awaiting_replies` how many of the board's comment threads await the
/// agent's reply. The browser's read leaves both out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardResponse")]
pub struct WireBoardResponse {
    pub board: WireBoard,
    pub revision: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub unread_changes: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub awaiting_replies: Option<u32>,
}
