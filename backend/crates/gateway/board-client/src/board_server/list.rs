use delta_wire::board_api::WireBoardListResponse;
use delta_wire::endpoint::{Endpoint, ListBoards};

use super::BoardServer;
use crate::BoardCliError;

impl BoardServer {
    /// `GET /board/boards`.
    pub fn list(&self) -> Result<WireBoardListResponse, BoardCliError> {
        self.call("GET", ListBoards::PATH, None)
    }
}
