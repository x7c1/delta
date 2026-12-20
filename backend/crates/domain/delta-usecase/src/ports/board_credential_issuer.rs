//! Issuing a Claude session the credential of the board API.

use delta_model::SessionId;

use crate::error::Result;

use super::BoardCredential;

/// Issues a session the credential its board command uses, every time Delta
/// launches Claude for it (a fresh spawn or a resume) and every time it adopts
/// a Claude pane that survived a restart of the server.
///
/// The server implements it: it mints the session's board token — replacing
/// any earlier one, so a resumed session's old token stops working — and
/// writes the session's credentials file, before the pane starts on a launch.
/// The file's path depends on the session alone (for a given server port), so
/// an adopted pane, whose environment was fixed when it was launched, finds
/// the new file where it looks. Withdrawing
/// the credential when the session ends is the server's own business, done
/// where it learns of that end.
///
/// Each credential belongs to one launch, named by the tmux session of its
/// pane: the session-ending events name the same pane
/// ([`SessionEvent::SessionClosed`] and [`SessionEvent::SpawnFailed`]), so the
/// server withdraws a credential only when the launch it was issued to ends —
/// an end of an earlier launch of the same session, published after a reopen
/// issued the next one, leaves the new credential alone.
///
/// [`SessionEvent::SessionClosed`]: crate::SessionEvent::SessionClosed
/// [`SessionEvent::SpawnFailed`]: crate::SessionEvent::SpawnFailed
pub trait BoardCredentialIssuer: Send + Sync {
    /// Mint `session`'s board token for boards under `workdir`, write its
    /// credentials file, and say how the launch hands both to Claude. The
    /// credential belongs to the launch whose pane is `pane_token`.
    ///
    /// A failure (the file could not be written) fails the launch, as a
    /// failure to write the session settings does; nothing is left issued.
    /// An adoption is not failed by it: the pane is already running.
    fn issue(
        &self,
        session: &SessionId,
        pane_token: &str,
        workdir: &str,
    ) -> Result<BoardCredential>;
}
