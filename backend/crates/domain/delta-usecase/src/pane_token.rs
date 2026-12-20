//! [`PaneToken`]: a Delta-minted tmux session name, decoupled from Claude's
//! `session_id`.
//!
//! Every tmux session Delta drives is named after a `PaneToken`, never after
//! Claude's `session_id`. This decoupling is what lets a closed conversation be
//! resumed under a fresh tmux session (`claude --resume <id>`) without the new
//! tmux session's name colliding with any existing one: the name is a token
//! Delta owns, not the conversation id.
//!
//! Tokens are minted by [`PaneTokenMinter`], which hands out `delta-<n>` for a
//! monotonically increasing `n`. The counter is atomic, so two mints never
//! collide (no randomness or wall-clock seeds involved), and
//! [`PaneTokenMinter::mint_free`] — the only way a token leaves the minter —
//! skips every `n` whose tmux session is still alive (one that survived a
//! server restart). A name adopted from such a surviving session is reserved
//! with the minter, so within one run no name is handed out twice, minted or
//! adopted. `delta-<n>` is always a valid tmux session name (no `.` or `:`).
//!
//! [`PaneTokenMinter`]: crate::PaneTokenMinter
//! [`PaneTokenMinter::mint_free`]: crate::PaneTokenMinter::mint_free

/// A Delta-minted tmux session name, e.g. `delta-1`.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct PaneToken(String);

impl PaneToken {
    /// The token as a tmux session name.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The `n`th token [`PaneTokenMinter`](crate::PaneTokenMinter) hands out:
    /// `delta-<n>`.
    pub(crate) fn minted(n: u64) -> Self {
        Self(format!("delta-{n}"))
    }

    /// The `n` of a token shaped like one [`Self::minted`] makes, `delta-<n>`;
    /// `None` for a name of any other form, which the minter never produces.
    pub(crate) fn minted_index(&self) -> Option<u64> {
        let digits = self.0.strip_prefix("delta-")?;
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        digits.parse().ok()
    }

    /// The launch key of an **adapter-backed** (terminal-less) session, derived
    /// from its session id: `adapter-<session-id>`.
    ///
    /// Such a session has no tmux pane at all, so this value is **never handed
    /// to tmux** — no `new-session`, no `has-session`, no `kill-session` is ever
    /// issued for it. It exists only because the accept→launch window is keyed
    /// by [`PaneToken`] (`LaunchingSpawn`, `finish_launch`), and an
    /// adapter-backed launch has to live in that same window so both providers
    /// share one launch shell. Deriving it from the session id (rather than
    /// minting one) keeps [`PaneTokenMinter`]'s counter — and the `delta-<n>`
    /// namespace tmux really uses — untouched, and makes the key both unique
    /// and reproducible without probing tmux for a free name.
    ///
    /// [`PaneTokenMinter`]: crate::PaneTokenMinter
    ///
    /// The `adapter-` prefix is what keeps it out of that namespace: a token
    /// that reached tmux by mistake could never collide with a real pane.
    pub(crate) fn for_adapter_launch(session_id: &delta_model::SessionId) -> Self {
        Self(format!("adapter-{}", session_id.as_str()))
    }

    /// The token of a tmux session a session row remembered from an earlier
    /// binding — possibly one minted by a previous Delta process, whose pane
    /// survived it. Not minted, because the name already exists in tmux: the
    /// whole point is to address *that* session again. The adopting path
    /// reserves the name with
    /// [`PaneTokenMinter::reserve`](crate::PaneTokenMinter::reserve), so the
    /// minter never hands it out within this run, not even after the adopted
    /// pane is killed.
    pub(crate) fn adopted(name: String) -> Self {
        Self(name)
    }

    /// Construct a token from a raw session name, for tests that seed the
    /// registry directly (the watchdog tests push a pending spawn whose token a
    /// production minter would otherwise own).
    #[cfg(test)]
    pub(crate) fn from_raw(name: impl Into<String>) -> Self {
        Self(name.into())
    }
}

impl std::fmt::Display for PaneToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::interactor::FakeTmux;
    use crate::PaneTokenMinter;

    #[tokio::test]
    async fn adapter_launch_key_is_derived_from_the_session_id_and_never_minted() {
        let minter = PaneTokenMinter::new();
        let session_id = delta_model::SessionId::from("sess-1");
        let key = PaneToken::for_adapter_launch(&session_id);
        assert_eq!(key.as_str(), "adapter-sess-1");
        // It is reproducible from the id alone…
        assert_eq!(key, PaneToken::for_adapter_launch(&session_id));
        // …and costs the tmux namespace nothing: the minter is untouched, and
        // the key could not collide with a `delta-<n>` pane even if it leaked.
        let next = minter
            .mint_free(&FakeTmux::default())
            .await
            .expect("probe succeeds");
        assert_eq!(next.as_str(), "delta-1");
        assert!(!key.as_str().starts_with("delta-"));
    }
}
