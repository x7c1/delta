//! Board tokens: the credential an agent's session uses for the board API
//! (`/board/*`), and nothing else.
//!
//! An agent must be able to change the boards in its working directory without
//! holding the per-run bearer token, since with that token it could call
//! `/api/*` and, for example, answer its own permission requests. So each
//! session gets a token of its own, which [`crate::board_auth_guard`] accepts
//! on `/board/*` only and which the bearer guard never accepts.
//!
//! A token is:
//!
//! - **unguessable** — minted like the bearer token and the one-time codes
//!   (`config::mint_secret`, 244 bits of entropy);
//! - **one per session** — minting again replaces the session's earlier token,
//!   and revoking drops it;
//! - **compared in constant time** — every outstanding token is compared in
//!   full, so the time a lookup takes says nothing about which bytes of a
//!   guess matched.
//!
//! Tokens live in memory only: a server restart drops every one of them.

use std::collections::HashMap;
use std::sync::Mutex;

use delta_usecase::SessionId;

use crate::auth_guard::constant_time_eq;
use crate::config::mint_secret;

/// The board token of each session that holds one.
#[derive(Debug, Default)]
pub struct BoardTokens {
    by_session: Mutex<HashMap<SessionId, String>>,
}

impl BoardTokens {
    /// An empty registry.
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Mint a fresh token for `session`, replacing any earlier one, and return
    /// it. The earlier token stops working at once.
    pub fn mint(&self, session: &SessionId) -> String {
        let token = mint_secret();
        self.lock().insert(session.clone(), token.clone());
        token
    }

    /// Drop the token of `session`, if it holds one.
    pub fn revoke(&self, session: &SessionId) {
        self.lock().remove(session);
    }

    /// The session `token` was minted for, or `None` for a revoked, replaced
    /// or unknown token.
    pub(crate) fn session_of(&self, token: &str) -> Option<SessionId> {
        // Compare against every entry, without stopping at a match, so the
        // time taken does not depend on where (or whether) the token is held.
        let mut found = None;
        for (session, held) in self.lock().iter() {
            if constant_time_eq(held.as_bytes(), token.as_bytes()) {
                found = Some(session.clone());
            }
        }
        found
    }

    /// Whether no session holds a token.
    #[cfg(test)]
    pub(crate) fn is_empty(&self) -> bool {
        self.lock().is_empty()
    }

    /// The registry, taking over a poisoned lock rather than propagating it:
    /// every update is a single map operation, so a panic elsewhere cannot
    /// leave the map half-changed.
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<SessionId, String>> {
        self.by_session
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_minted_token_names_its_session_until_revoked() {
        let tokens = BoardTokens::new();
        let session = SessionId::from("sess-a");
        let token = tokens.mint(&session);
        assert_eq!(tokens.session_of(&token), Some(session.clone()));

        tokens.revoke(&session);
        assert_eq!(tokens.session_of(&token), None);
    }

    #[test]
    fn minting_again_replaces_the_earlier_token() {
        let tokens = BoardTokens::new();
        let session = SessionId::from("sess-a");
        let first = tokens.mint(&session);
        let second = tokens.mint(&session);
        assert_ne!(first, second);
        assert_eq!(tokens.session_of(&first), None);
        assert_eq!(tokens.session_of(&second), Some(session));
    }

    #[test]
    fn each_session_gets_its_own_token() {
        let tokens = BoardTokens::new();
        let a = SessionId::from("sess-a");
        let b = SessionId::from("sess-b");
        let token_a = tokens.mint(&a);
        let token_b = tokens.mint(&b);
        assert_eq!(tokens.session_of(&token_a), Some(a));
        assert_eq!(tokens.session_of(&token_b), Some(b));
        assert_eq!(tokens.session_of("not-a-token"), None);
        assert_eq!(tokens.session_of(""), None);
    }
}
