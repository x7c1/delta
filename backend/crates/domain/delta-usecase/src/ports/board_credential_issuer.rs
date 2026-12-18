//! Issuing a Claude session the credential of the board API.

use delta_model::SessionId;

use crate::error::Result;

use super::BoardCredential;

/// Issues a session the credential its board command uses, every time Delta
/// launches Claude for it (a fresh spawn or a resume).
///
/// The server implements it: it mints the session's board token — replacing
/// any earlier one, so a resumed session's old token stops working — and
/// writes the session's credentials file before the pane starts. Withdrawing
/// the credential when the session ends is the server's own business, done
/// where it learns of that end.
pub trait BoardCredentialIssuer: Send + Sync {
    /// Mint `session`'s board token for boards under `workdir`, write its
    /// credentials file, and say how the launch hands both to Claude.
    ///
    /// A failure (the file could not be written) fails the launch, as a
    /// failure to write the session settings does; nothing is left issued.
    fn issue(&self, session: &SessionId, workdir: &str) -> Result<BoardCredential>;
}
