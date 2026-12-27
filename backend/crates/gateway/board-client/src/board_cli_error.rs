//! Why a `delta-board` command failed.

use std::net::SocketAddr;
use std::path::PathBuf;

use crate::credentials::CREDENTIALS_VAR;

/// Why a `delta-board` command did not do what it was asked.
///
/// [`BoardCliError::Usage`] exits `2`; every other variant exits `1`
/// ([`BoardCliError::exit_code`]). Each message is one line, written to stderr
/// after `delta-board: `.
#[derive(Debug, thiserror::Error)]
pub enum BoardCliError {
    /// The arguments do not form a command. `usage` is the usage of the
    /// command they were meant for, or of every command when that is unknown.
    #[error("{message}")]
    Usage { message: String, usage: String },
    #[error("this command runs only inside a delta session: {CREDENTIALS_VAR} is not set")]
    NotInSession,
    #[error(
        "this command runs only inside a delta session: the credentials file {} \
         ({CREDENTIALS_VAR}) does not exist",
        path.display()
    )]
    NoCredentialsFile { path: PathBuf },
    #[error("could not read the credentials file {}: {source}", path.display())]
    CredentialsUnreadable {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error(
        "refusing the credentials file {}: other users may read it (mode {mode:o}); \
         it must be readable by its owner only",
        path.display()
    )]
    CredentialsExposed { path: PathBuf, mode: u32 },
    #[error("the credentials file {} is not valid: {source}", path.display())]
    CredentialsMalformed {
        path: PathBuf,
        source: serde_json::Error,
    },
    #[error("the credentials file {} holds no usable token", path.display())]
    UnusableToken { path: PathBuf },
    #[error("the credentials file names {url}, which is not an http://host:port origin")]
    UnusableUrl { url: String },
    #[error("{} is outside the session's working directory {}", path.display(), workdir.display())]
    OutsideWorkdir { path: PathBuf, workdir: PathBuf },
    #[error("the path {} is not valid UTF-8", path.display())]
    NotUtf8 { path: PathBuf },
    #[error("could not read the batch from stdin: {source}")]
    StdinUnreadable { source: std::io::Error },
    #[error("stdin is not a batch of the form {{\"ops\": [ … ]}}: {source}")]
    MalformedBatch { source: serde_json::Error },
    #[error("no delta server answered at {url}: {source}")]
    NotListening { url: String, source: std::io::Error },
    #[error("could not talk to the delta server at {addr}: {source}")]
    Io {
        addr: SocketAddr,
        source: std::io::Error,
    },
    #[error(
        "the server refused this session's board credential: it is no longer valid (the \
         session ended, or the server restarted)"
    )]
    CredentialRefused,
    /// The server answered with its error shape.
    #[error("{}", server_message(error, *index))]
    Server {
        status: u16,
        error: String,
        index: Option<usize>,
    },
    /// The server answered with a status and a body that is not its error
    /// shape (the framework's plain-text refusal of a body that does not
    /// decode, for one).
    #[error("the server answered {status}: {body}")]
    UnexpectedStatus { status: u16, body: String },
    /// The answer is not an HTTP/1.1 response this command can read;
    /// `reason` says what is wrong with it.
    #[error("the server answered with a response that could not be read: {reason}")]
    MalformedResponse { reason: String },
    /// A success answer whose body is not the shape the endpoint returns.
    #[error("the server answered with a body that could not be read: {source}")]
    UnexpectedBody { source: serde_json::Error },
    #[error("the board has no node with id {id}")]
    NoSuchNode { id: String },
    #[error(
        "more than one of a node, an edge, a lane and a group has id {id}: give --node, --edge, \
         --lane or --group"
    )]
    AmbiguousTarget { id: String },
    #[error("could not write the output: {source}")]
    Output { source: std::io::Error },
}

impl BoardCliError {
    /// The process exit code for this failure: `2` for a usage error, `1`
    /// for anything else.
    pub fn exit_code(&self) -> i32 {
        match self {
            BoardCliError::Usage { .. } => 2,
            _ => 1,
        }
    }
}

/// The server's `error` text, led by the failing operation's index when the
/// text does not already name it.
fn server_message(error: &str, index: Option<usize>) -> String {
    match index {
        Some(index) if !error.starts_with(&format!("operation {index}:")) => {
            format!("operation {index}: {error}")
        }
        _ => error.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refused_batch_names_its_index_once() {
        let named = BoardCliError::Server {
            status: 422,
            error: "operation 1: no node has id \"ghost\"".into(),
            index: Some(1),
        };
        assert_eq!(named.to_string(), "operation 1: no node has id \"ghost\"");
        let unnamed = BoardCliError::Server {
            status: 422,
            error: "no node has id \"ghost\"".into(),
            index: Some(2),
        };
        assert_eq!(unnamed.to_string(), "operation 2: no node has id \"ghost\"");
    }

    #[test]
    fn only_a_usage_error_exits_2() {
        let usage = BoardCliError::Usage {
            message: "m".into(),
            usage: "u".into(),
        };
        assert_eq!(usage.exit_code(), 2);
        assert_eq!(BoardCliError::NotInSession.exit_code(), 1);
        assert_eq!(BoardCliError::CredentialRefused.exit_code(), 1);
    }
}
