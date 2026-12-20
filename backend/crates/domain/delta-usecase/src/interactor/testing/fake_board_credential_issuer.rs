//! In-memory [`BoardCredentialIssuer`] fake for the launch tests.

use std::sync::Mutex;

use delta_model::SessionId;

use crate::error::{Error, Result};
use crate::ports::{BoardCredential, BoardCredentialIssuer};

/// The plugin directory every credential the fake issues names.
pub(crate) const FAKE_BOARD_PLUGIN_DIR: &str = "/data/board-plugin";

/// The environment variable every credential the fake issues names.
pub(crate) const FAKE_BOARD_CREDENTIALS_VAR: &str = "DELTA_BOARD_CREDENTIALS";

/// One recorded [`BoardCredentialIssuer::issue`] call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct IssuedCredential {
    pub(crate) session: String,
    /// The tmux session of the launch the credential belongs to.
    pub(crate) pane_token: String,
    pub(crate) workdir: String,
}

/// Records every credential asked for and answers with fixed paths, or fails
/// every request when built with [`Self::failing`].
#[derive(Default)]
pub(crate) struct FakeBoardCredentialIssuer {
    fail: bool,
    /// Every `issue` call, in order — a failed one included.
    pub(crate) issued: Mutex<Vec<IssuedCredential>>,
}

impl FakeBoardCredentialIssuer {
    /// An issuer whose credentials file can never be written.
    pub(crate) fn failing() -> Self {
        Self {
            fail: true,
            ..Self::default()
        }
    }

    /// The credentials file the fake names for `session`.
    pub(crate) fn credentials_path(session: &str) -> String {
        format!("/data/board-credentials/{session}.json")
    }

    /// The `VAR=path` argument a launch for `session` carries.
    pub(crate) fn assignment(session: &str) -> String {
        format!(
            "{FAKE_BOARD_CREDENTIALS_VAR}={}",
            Self::credentials_path(session)
        )
    }

    /// Every `issue` call so far.
    pub(crate) fn issued(&self) -> Vec<IssuedCredential> {
        self.issued.lock().unwrap().clone()
    }
}

impl BoardCredentialIssuer for FakeBoardCredentialIssuer {
    fn issue(
        &self,
        session: &SessionId,
        pane_token: &str,
        workdir: &str,
    ) -> Result<BoardCredential> {
        self.issued.lock().unwrap().push(IssuedCredential {
            session: session.as_str().to_owned(),
            pane_token: pane_token.to_owned(),
            workdir: workdir.to_owned(),
        });
        if self.fail {
            return Err(Error::BoardCredential {
                session: session.as_str().to_owned(),
                cause: std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "the credentials file could not be written",
                )
                .into(),
            });
        }
        Ok(BoardCredential {
            plugin_dir: FAKE_BOARD_PLUGIN_DIR.to_owned(),
            credentials_var: FAKE_BOARD_CREDENTIALS_VAR.to_owned(),
            credentials_path: Self::credentials_path(session.as_str()),
        })
    }
}
