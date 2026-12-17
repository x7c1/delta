use delta_wire::board_api::{WireBoard, WireCreateBoardRequest};
use delta_wire::endpoint::{CreateBoard, Endpoint};

use super::{to_json, BoardServer};
use crate::BoardCliError;

impl BoardServer {
    /// `POST /board/boards`.
    pub fn create(&self, request: &WireCreateBoardRequest) -> Result<WireBoard, BoardCliError> {
        self.call("POST", CreateBoard::PATH, Some(to_json(request)))
    }
}
