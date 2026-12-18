use delta_wire::board_api::WireBoardResponse;
use delta_wire::endpoint::{Endpoint, GetBoard};

use super::{with_path, BoardServer};
use crate::BoardCliError;

impl BoardServer {
    /// `GET /board/board?path=`.
    pub fn board(&self, path: &str) -> Result<WireBoardResponse, BoardCliError> {
        self.call("GET", &with_path(GetBoard::PATH, path), None)
    }
}
