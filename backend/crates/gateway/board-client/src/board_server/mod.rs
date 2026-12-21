//! The board API of the running server, spoken over plain HTTP/1.1.
//!
//! Each endpoint is a method in a submodule of its own; `call` is the one
//! request-and-answer exchange they all go through.

mod apply;
mod board;
mod call;
mod changes;
mod comments;
mod create;
mod delete;
mod list;

use std::time::Duration;

use crate::{BoardCliError, Credentials};

/// How long a request waits to connect, and then for each read and write.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// The board API at the origin of a session's credentials, presenting its
/// board token. Each call is one request on a connection of its own.
#[derive(Debug, Clone)]
pub(crate) struct BoardServer {
    /// The origin as the credentials name it, for messages.
    url: String,
    /// `host:port`, sent as `Host`.
    authority: String,
    token: String,
}

impl BoardServer {
    /// The server the credentials name. Only an `http://host[:port]` origin
    /// is taken: the server listens on the loopback interface over plain
    /// HTTP.
    pub fn new(credentials: &Credentials) -> Result<BoardServer, BoardCliError> {
        let unusable = || BoardCliError::UnusableUrl {
            url: credentials.url.clone(),
        };
        let authority = credentials
            .url
            .strip_prefix("http://")
            .map(|rest| rest.trim_end_matches('/'))
            .filter(|authority| {
                !authority.is_empty()
                    && !authority.contains(['/', '?', '#', '@'])
                    && !authority
                        .chars()
                        .any(|c| c.is_control() || c.is_whitespace())
            })
            .ok_or_else(unusable)?;
        Ok(BoardServer {
            url: credentials.url.clone(),
            authority: authority.to_owned(),
            token: credentials.token.clone(),
        })
    }
}

fn to_json(body: &impl serde::Serialize) -> Vec<u8> {
    // The request shapes are plain strings and lists, which always serialize.
    serde_json::to_vec(body).expect("a board API request serializes")
}

/// `endpoint` with the board path in its query, percent-encoded.
fn with_path(endpoint: &str, path: &str) -> String {
    format!("{endpoint}?path={}", percent_encode(path, b"-._~/"))
}

/// `text` percent-encoded, keeping ASCII letters, digits and the bytes in
/// `kept` as they are.
fn percent_encode(text: &str, kept: &[u8]) -> String {
    let mut encoded = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || kept.contains(&byte) {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

#[cfg(test)]
mod testing;

#[cfg(test)]
mod tests {
    use super::testing::server;
    use super::*;

    #[test]
    fn takes_only_an_http_origin() {
        assert_eq!(
            server("http://127.0.0.1:7878/").unwrap().authority,
            "127.0.0.1:7878"
        );
        for bad in [
            "https://127.0.0.1:7878",
            "127.0.0.1:7878",
            "http://",
            "http://127.0.0.1:7878/board",
            "http://user@127.0.0.1",
            "http://127.0.0.1:7878\r\nX: y",
        ] {
            assert!(
                matches!(server(bad), Err(BoardCliError::UnusableUrl { .. })),
                "{bad}"
            );
        }
    }

    #[test]
    fn the_board_path_is_percent_encoded() {
        assert_eq!(
            with_path("/board/board", "docs/注文 a&b.board.json"),
            "/board/board?path=docs/%E6%B3%A8%E6%96%87%20a%26b.board.json"
        );
    }
}
