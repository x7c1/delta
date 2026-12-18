//! The revision of a board file.

use std::fmt::Write as _;

use sha2::{Digest, Sha256};

/// The revision of a board file whose bytes are `text`: the lowercase hex
/// SHA-256 of those bytes.
///
/// Taken from the bytes rather than from the board they parse to, so it
/// changes exactly when the file does, whoever wrote it — Delta, an editor,
/// or a branch switch — and two readers of one file always agree on it.
pub(super) fn revision_of(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .fold(String::with_capacity(64), |mut hex, byte| {
            let _ = write!(hex, "{byte:02x}");
            hex
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_the_hex_sha256_of_the_bytes() {
        assert_eq!(
            revision_of("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_ne!(revision_of("abc"), revision_of("abc "));
    }
}
