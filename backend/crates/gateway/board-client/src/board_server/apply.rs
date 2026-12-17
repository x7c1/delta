use delta_wire::board_api::{WireBoardOpsRequest, WireBoardOpsResponse};
use delta_wire::endpoint::{ApplyBoardOps, Endpoint};

use super::{to_json, with_path, BoardServer};
use crate::BoardCliError;

impl BoardServer {
    /// `POST /board/board/ops?path=`.
    pub fn apply(
        &self,
        path: &str,
        request: &WireBoardOpsRequest,
    ) -> Result<WireBoardOpsResponse, BoardCliError> {
        self.call(
            "POST",
            &with_path(ApplyBoardOps::PATH, path),
            Some(to_json(request)),
        )
    }
}
