use delta_wire::board_api::WireBoardChangesResponse;
use delta_wire::endpoint::{Endpoint, GetBoardChanges};

use super::{with_path, BoardServer};
use crate::BoardCliError;

impl BoardServer {
    /// `GET /board/board/changes?path=`, with `&all=true` when `all`.
    pub fn changes(
        &self,
        path: &str,
        all: bool,
    ) -> Result<WireBoardChangesResponse, BoardCliError> {
        let mut target = with_path(GetBoardChanges::PATH, path);
        if all {
            target.push_str("&all=true");
        }
        self.call("GET", &target, None)
    }
}
