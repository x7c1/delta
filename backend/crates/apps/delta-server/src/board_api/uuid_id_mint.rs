//! The random tokens of the ids the board API assigns.

use delta_model::IdMint;

/// How many hex digits of a v4 UUID make a token.
const TOKEN_LEN: usize = 8;

/// An [`IdMint`] drawing each token from a fresh v4 UUID: its first
/// [`TOKEN_LEN`] lowercase hex digits, 32 random bits. Short enough to read in
/// a board file; the model asks again on a collision.
#[derive(Debug, Clone, Copy, Default)]
pub(super) struct UuidIdMint;

impl IdMint for UuidIdMint {
    fn fresh_token(&mut self) -> String {
        let mut token = uuid::Uuid::new_v4().simple().to_string();
        token.truncate(TOKEN_LEN);
        token
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_is_eight_lowercase_hex_digits() {
        let token = UuidIdMint.fresh_token();
        assert_eq!(token.len(), TOKEN_LEN);
        assert!(token
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        assert_ne!(token, UuidIdMint.fresh_token());
    }
}
