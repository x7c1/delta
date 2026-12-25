//! The source of the random tokens in the ids Delta assigns.

/// A source of fresh random tokens for the ids Delta assigns.
///
/// Ids are random rather than counted so that two branches of the same
/// repository that each add a node do not collide when merged. The model
/// stays deterministic by taking the randomness from the caller.
pub trait IdMint {
    /// A fresh token: lowercase ASCII letters and digits. [`Board::apply`](super::Board::apply)
    /// turns it into `l-<token>`, `n-<token>` or `e-<token>`, and asks again
    /// when the board already has that id.
    fn fresh_token(&mut self) -> String;
}
