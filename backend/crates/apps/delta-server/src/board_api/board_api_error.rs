//! A board API failure rendered as an HTTP response.

use std::path::PathBuf;

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use board_file::{ReadError, WriteError};
use delta_model::{BoardError, BoardId, SessionId};
use delta_wire::board_api::WireBoardErrorBody;

use super::read_problem::ReadProblem;
use super::{BoardPath, PathRule};

/// Stable codes of the error body, one per kind of failure.
const PATH_INVALID_CODE: &str = "board_path_invalid";
const NOT_FOUND_CODE: &str = "board_not_found";
const EXISTS_CODE: &str = "board_exists";
const PARENT_MISSING_CODE: &str = "board_parent_missing";
const UNREADABLE_CODE: &str = "board_unreadable";
const INVALID_CODE: &str = "board_invalid";
const OPS_REFUSED_CODE: &str = "board_ops_refused";
const IO_CODE: &str = "board_io";
const INTERNAL_CODE: &str = "board_internal";
const SESSION_NOT_FOUND_CODE: &str = "session_not_found";

/// Why a board request failed. The single place the board API maps its
/// failures onto status codes and error bodies.
#[derive(Debug)]
pub(crate) enum BoardApiError {
    /// The session the board token was minted for no longer exists (`401`,
    /// no body, like a refused token).
    SessionGone,
    /// The session the browser named in the path does not exist (`404`, as
    /// the other `/api/sessions/{id}/…` routes answer it).
    UnknownSession(SessionId),
    /// The board path breaks a rule (`400`).
    Path(PathRule),
    /// No board file is at the path (`404`).
    NotFound {
        path: BoardPath,
        detail: &'static str,
    },
    /// A file is already at the path a board is to be created at (`409`).
    Exists(BoardPath),
    /// The directory a board is to be created in does not exist (`400`).
    ParentMissing(BoardPath),
    /// The file is not a board this server can read (`422`).
    Unreadable { path: BoardPath, source: ReadError },
    /// A board to be created breaks a rule of the model, such as an empty
    /// title (`422`).
    Invalid(BoardError),
    /// A batch of operations was refused (`422`); nothing was written.
    OpsRefused(BoardError),
    /// A file could not be read or written (`500`, logged with the path).
    Io {
        path: PathBuf,
        source: std::io::Error,
    },
    /// The session store could not be read while looking up the request's
    /// session — the one its board token was minted for, or the one the
    /// browser named in the path (`500`, logged).
    SessionLookup {
        session: SessionId,
        source: delta_usecase::Error,
    },
    /// The board's recorded changes could not be read (`500`, logged).
    ChangeHistory {
        board: BoardId,
        source: delta_usecase::Error,
    },
    /// The blocking task that did the board work panicked or was cancelled
    /// (`500`, logged).
    TaskAborted(tokio::task::JoinError),
}

impl BoardApiError {
    /// The error [`board_file::read`] or [`board_file::read_with_text`]
    /// reported for the board at `path`.
    pub(super) fn from_read(path: &BoardPath, err: ReadError) -> Self {
        match err {
            ReadError::Io { source, .. } if source.kind() == std::io::ErrorKind::NotFound => {
                BoardApiError::NotFound {
                    path: path.clone(),
                    detail: "no file is there",
                }
            }
            ReadError::Io { path, source } => BoardApiError::Io { path, source },
            source => BoardApiError::Unreadable {
                path: path.clone(),
                source,
            },
        }
    }

    /// The error [`board_file::write`] reported.
    pub(super) fn from_write(err: WriteError) -> Self {
        match err {
            WriteError::SymbolicLink { .. } => BoardApiError::Path(PathRule::SymbolicLink),
            WriteError::Io { path, source } => BoardApiError::Io { path, source },
        }
    }
}

impl IntoResponse for BoardApiError {
    fn into_response(self) -> Response {
        let body = |error: String, code: &str| WireBoardErrorBody {
            error,
            code: code.to_owned(),
            kind: None,
            index: None,
            found_version: None,
        };
        let (status, body) = match self {
            BoardApiError::SessionGone => return StatusCode::UNAUTHORIZED.into_response(),
            BoardApiError::UnknownSession(session) => (
                StatusCode::NOT_FOUND,
                body(format!("no session {session}"), SESSION_NOT_FOUND_CODE),
            ),
            BoardApiError::Path(rule) => (
                StatusCode::BAD_REQUEST,
                WireBoardErrorBody {
                    kind: Some(rule.kind().to_owned()),
                    ..body(rule.message().to_owned(), PATH_INVALID_CODE)
                },
            ),
            BoardApiError::NotFound { path, detail } => (
                StatusCode::NOT_FOUND,
                body(format!("no board at {path}: {detail}"), NOT_FOUND_CODE),
            ),
            BoardApiError::Exists(path) => (
                StatusCode::CONFLICT,
                body(format!("{path} already exists"), EXISTS_CODE),
            ),
            BoardApiError::ParentMissing(path) => (
                StatusCode::BAD_REQUEST,
                body(
                    format!("the directory {path} would go in does not exist"),
                    PARENT_MISSING_CODE,
                ),
            ),
            BoardApiError::Unreadable { path, source } => {
                let problem = ReadProblem::of(&source);
                (
                    StatusCode::UNPROCESSABLE_ENTITY,
                    WireBoardErrorBody {
                        kind: Some(problem.kind.to_owned()),
                        found_version: problem.found_version,
                        ..body(
                            format!("cannot read the board at {path}: {}", problem.message),
                            UNREADABLE_CODE,
                        )
                    },
                )
            }
            BoardApiError::Invalid(err) => (
                StatusCode::UNPROCESSABLE_ENTITY,
                WireBoardErrorBody {
                    kind: Some(board_rule(&err).to_owned()),
                    ..body(err.to_string(), INVALID_CODE)
                },
            ),
            BoardApiError::OpsRefused(err) => {
                let (index, cause) = match &err {
                    BoardError::InOperation { index, cause } => (Some(*index), cause.as_ref()),
                    other => (None, other),
                };
                (
                    StatusCode::UNPROCESSABLE_ENTITY,
                    WireBoardErrorBody {
                        kind: Some(board_rule(cause).to_owned()),
                        index,
                        ..body(err.to_string(), OPS_REFUSED_CODE)
                    },
                )
            }
            BoardApiError::Io { path, source } => {
                tracing::error!(path = %path.display(), error = %source, "board file I/O failed");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    body(
                        format!("cannot access {}: {source}", path.display()),
                        IO_CODE,
                    ),
                )
            }
            BoardApiError::SessionLookup { session, source } => {
                let cause = delta_usecase::with_causes(&source);
                tracing::error!(session = %session, error = %cause, "board session lookup failed");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    body(
                        format!("cannot look up session {session}: {cause}"),
                        INTERNAL_CODE,
                    ),
                )
            }
            BoardApiError::ChangeHistory { board, source } => {
                let cause = delta_usecase::with_causes(&source);
                tracing::error!(board = %board, error = %cause, "board change history read failed");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    body(
                        format!("cannot read the changes of board {board}: {cause}"),
                        INTERNAL_CODE,
                    ),
                )
            }
            BoardApiError::TaskAborted(source) => {
                tracing::error!(error = %source, "board task did not finish");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    body(
                        format!("a board task did not finish: {source}"),
                        INTERNAL_CODE,
                    ),
                )
            }
        };
        (status, Json(body)).into_response()
    }
}

/// The stable name of the board rule `err` broke, the `kind` of the error
/// body.
fn board_rule(err: &BoardError) -> &'static str {
    match err {
        BoardError::InvalidId { .. } => "invalid_id",
        BoardError::DuplicateNode { .. } => "duplicate_node",
        BoardError::DuplicateEdge { .. } => "duplicate_edge",
        BoardError::EmptyText { .. } => "empty_text",
        BoardError::LineBreak { .. } => "line_break",
        BoardError::DanglingEdge { .. } => "dangling_edge",
        BoardError::UnknownNode { .. } => "unknown_node",
        BoardError::UnknownEdge { .. } => "unknown_edge",
        BoardError::MintExhausted { .. } => "mint_exhausted",
        BoardError::InOperation { cause, .. } => board_rule(cause),
    }
}
