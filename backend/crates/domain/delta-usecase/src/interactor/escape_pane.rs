//! Pressing `Escape` in a session's pane on the user's behalf.
//!
//! Several controls do what a human would at the keyboard: cancelling a
//! dispatched send whose keystrokes still sit in the composer
//! ([`cancel_send`](super::cancel_send)), clearing the pane before an
//! echo-deadline re-type ([`echo_deadline`](super::echo_deadline)), and
//! stopping a running Claude turn ([`stop_turn`](super::stop_turn)). They all
//! inject the same single keystroke — the pinned [`cancel_keys`] sequence — so
//! it is built in one place.
//!
//! Stopping a turn also has to leave the composer empty, which the Escape alone
//! does not: when Claude Code drops a prompt that had submitted but drew no
//! reply yet, it restores that prompt into the composer, and the Escape does
//! not clear it, so stopping a turn follows the `Escape` with keys that clear
//! the composer (see [`press_escape_and_clear_composer`]).
//!
//! [`press_escape_and_clear_composer`]: SessionContext::press_escape_and_clear_composer

use crate::error::Result;
use crate::interactor::question_keys::{cancel_keys, Key};
use crate::interactor::session_actor::actor::SessionContext;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};

impl<T, X, S, W, G> SessionContext<'_, T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Inject a single `Escape` keystroke into `pane`.
    pub(in crate::interactor) async fn press_escape(&self, pane: &str) -> Result<()> {
        let keys = cancel_keys();
        let names: Vec<&str> = keys.iter().map(|key| key.tmux_name()).collect();
        self.tmux.send_keys(pane, &names).await
    }

    /// Inject `Escape`, `Space`, `Escape`, `Escape` into `pane`: interrupt
    /// whatever Claude is doing and leave its composer empty, without arming
    /// Claude Code's exit.
    ///
    /// The first `Escape` — the pinned [`cancel_keys`] sequence — interrupts
    /// a streaming reply. The rest clears the composer, because Claude Code
    /// restores a prompt it dropped before any reply streamed into the
    /// composer, and the next send typed there would be spliced into it.
    /// Claude Code clears a composer holding text whole — however many lines
    /// it holds and wherever its cursor sits — on a second `Escape` pressed
    /// shortly after the first; `C-u` would clear only the cursor's line. On
    /// an empty composer, though, that double `Escape` opens the rewind menu
    /// once the conversation has a message, so a `Space` is typed first: the
    /// composer then always holds text when the double `Escape` arrives, and
    /// is empty after it.
    ///
    /// `Ctrl+C` is not used, although it clears the composer too: Claude Code
    /// takes every `Ctrl+C` — on an empty composer or one holding text — as the
    /// first of the two presses that exit it, shows "Press Ctrl-C again to
    /// exit", and a `Ctrl+C` the user presses in the pane while that hint shows
    /// ends the session. No other keystroke, typed text included, disarms it.
    ///
    /// Observed on Claude Code 2.1.334, with the keys sent as
    /// [`TmuxDriver::send_keys`] sends them: an interrupted streaming reply, a
    /// restored prompt, and a multi-line composer with the cursor mid-text all
    /// end with an empty composer, no exit hint and no rewind menu, and a
    /// single `Escape` the user presses in the pane right after does not open
    /// the rewind menu either. A side effect: Claude Code saves a composer
    /// cleared this way to its prompt history, so a restored prompt appears
    /// there again, with the `Space` inserted at the cursor.
    ///
    /// The keys must reach the TUI as separate keystrokes:
    /// [`TmuxDriver::send_keys`] sends each one on its own, whereas an `ESC`
    /// byte immediately followed by another byte is read as a `Meta`
    /// combination.
    ///
    /// [`TmuxDriver::send_keys`]: crate::ports::TmuxDriver::send_keys
    pub(in crate::interactor) async fn press_escape_and_clear_composer(
        &self,
        pane: &str,
    ) -> Result<()> {
        let mut keys = cancel_keys();
        keys.extend([Key::Space, Key::Escape, Key::Escape]);
        let names: Vec<&str> = keys.iter().map(|key| key.tmux_name()).collect();
        self.tmux.send_keys(pane, &names).await
    }
}
