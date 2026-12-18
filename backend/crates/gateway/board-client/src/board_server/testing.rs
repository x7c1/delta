//! Test helpers shared by the board server's submodules.

use super::BoardServer;
use crate::{BoardCliError, Credentials};

/// The server at `url`, with a placeholder token and working directory.
pub(super) fn server(url: &str) -> Result<BoardServer, BoardCliError> {
    BoardServer::new(&Credentials {
        url: url.into(),
        token: "t".into(),
        workdir: "/w".into(),
    })
}
