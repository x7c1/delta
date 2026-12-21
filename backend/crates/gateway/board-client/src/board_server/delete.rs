use delta_wire::endpoint::{DeleteBoard, Endpoint};

use super::{with_path, BoardServer};
use crate::BoardCliError;

impl BoardServer {
    /// `DELETE /board/board?path=`, answered with no body.
    pub fn delete(&self, path: &str) -> Result<(), BoardCliError> {
        self.call_without_answer("DELETE", &with_path(DeleteBoard::PATH, path), None)
    }
}
