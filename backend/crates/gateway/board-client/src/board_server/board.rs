use delta_wire::board_api::WireBoard;
use delta_wire::endpoint::{Endpoint, GetBoard};

use super::{with_path, BoardServer};
use crate::BoardCliError;

impl BoardServer {
    /// `GET /board/board?path=`.
    pub fn board(&self, path: &str) -> Result<WireBoard, BoardCliError> {
        self.call("GET", &with_path(GetBoard::PATH, path), None)
    }
}
