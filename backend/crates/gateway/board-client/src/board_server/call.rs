//! One request and its answer: the connection, the HTTP/1.1 exchange, and
//! reading the answer as the expected shape or as the error it is.

use std::io::{Read as _, Write as _};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs as _};

use delta_wire::board_api::WireBoardErrorBody;
use serde::de::DeserializeOwned;

use super::{BoardServer, REQUEST_TIMEOUT};
use crate::http_response::HttpResponse;
use crate::BoardCliError;

impl BoardServer {
    /// Send one request and read its answer as `R`, or as the error it is.
    pub(super) fn call<R: DeserializeOwned>(
        &self,
        method: &str,
        target: &str,
        body: Option<Vec<u8>>,
    ) -> Result<R, BoardCliError> {
        let response = self.exchange(method, target, body)?;
        match response.status {
            200..=299 => serde_json::from_slice(&response.body)
                .map_err(|source| BoardCliError::UnexpectedBody { source }),
            401 => Err(BoardCliError::CredentialRefused),
            status => Err(error_of(status, &response.body)),
        }
    }

    /// Send one request whose success carries no body (`204`), or read the
    /// error it is.
    pub(super) fn call_without_answer(
        &self,
        method: &str,
        target: &str,
        body: Option<Vec<u8>>,
    ) -> Result<(), BoardCliError> {
        let response = self.exchange(method, target, body)?;
        match response.status {
            200..=299 => Ok(()),
            401 => Err(BoardCliError::CredentialRefused),
            status => Err(error_of(status, &response.body)),
        }
    }

    fn exchange(
        &self,
        method: &str,
        target: &str,
        body: Option<Vec<u8>>,
    ) -> Result<HttpResponse, BoardCliError> {
        let (mut stream, addr) = self.connect()?;
        let io = |source| BoardCliError::Io { addr, source };
        stream.set_read_timeout(Some(REQUEST_TIMEOUT)).map_err(io)?;
        stream
            .set_write_timeout(Some(REQUEST_TIMEOUT))
            .map_err(io)?;
        let body = body.unwrap_or_default();
        let mut request = format!(
            "{method} {target} HTTP/1.1\r\nHost: {authority}\r\nAuthorization: Bearer {token}\r\n\
             Content-Length: {length}\r\nConnection: close\r\n",
            authority = self.authority,
            token = self.token,
            length = body.len(),
        );
        if !body.is_empty() {
            request.push_str("Content-Type: application/json\r\n");
        }
        request.push_str("\r\n");
        stream.write_all(request.as_bytes()).map_err(io)?;
        stream.write_all(&body).map_err(io)?;
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).map_err(io)?;
        HttpResponse::parse(&raw).map_err(|reason| BoardCliError::MalformedResponse { reason })
    }

    /// A connection to the first address of the authority that answers.
    fn connect(&self) -> Result<(TcpStream, SocketAddr), BoardCliError> {
        let not_listening = |source| BoardCliError::NotListening {
            url: self.url.clone(),
            source,
        };
        let with_port = if has_port(&self.authority) {
            self.authority.clone()
        } else {
            format!("{}:80", self.authority)
        };
        let mut last_error = None;
        for addr in with_port.to_socket_addrs().map_err(not_listening)? {
            match TcpStream::connect_timeout(&addr, REQUEST_TIMEOUT) {
                Ok(stream) => return Ok((stream, addr)),
                Err(err) => last_error = Some(err),
            }
        }
        Err(not_listening(last_error.unwrap_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "the host has no address")
        })))
    }
}

/// True when `authority` ends in a port (`host:port`, `[v6]:port`).
fn has_port(authority: &str) -> bool {
    match authority.rsplit_once(':') {
        Some((host, port)) => {
            !port.is_empty()
                && port.chars().all(|c| c.is_ascii_digit())
                && (!host.contains(':') || host.ends_with(']'))
        }
        None => false,
    }
}

/// The error a non-success answer stands for: the server's error shape when
/// the body is one, else the status and the body's text.
fn error_of(status: u16, body: &[u8]) -> BoardCliError {
    match serde_json::from_slice::<WireBoardErrorBody>(body) {
        Ok(body) => BoardCliError::Server {
            status,
            error: body.error,
            index: body.index,
        },
        Err(_) => {
            let text = String::from_utf8_lossy(body);
            let text = text.trim();
            BoardCliError::UnexpectedStatus {
                status,
                body: if text.is_empty() {
                    "no body".to_owned()
                } else {
                    text.lines().collect::<Vec<_>>().join(" ")
                },
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::server;
    use super::*;

    #[test]
    fn knows_when_an_authority_has_a_port() {
        assert!(has_port("127.0.0.1:7878"));
        assert!(has_port("[::1]:7878"));
        assert!(!has_port("localhost"));
        assert!(!has_port("[::1]"));
    }

    #[test]
    fn an_error_body_becomes_the_servers_error() {
        let body = br#"{"error":"operation 1: no node has id \"ghost\"","code":"board_ops_refused","kind":"unknown_node","index":1}"#;
        assert!(matches!(
            error_of(422, body),
            BoardCliError::Server {
                status: 422,
                index: Some(1),
                ..
            }
        ));
        let plain = error_of(422, b"Failed to deserialize the JSON body\n");
        assert_eq!(
            plain.to_string(),
            "the server answered 422: Failed to deserialize the JSON body"
        );
    }

    #[test]
    fn a_closed_port_is_not_listening() {
        // Bind and drop, so the port is very likely closed.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let err = server(&format!("http://127.0.0.1:{port}"))
            .unwrap()
            .list()
            .unwrap_err();
        assert!(matches!(err, BoardCliError::NotListening { .. }), "{err}");
    }
}
