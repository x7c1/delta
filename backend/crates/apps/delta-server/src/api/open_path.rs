//! `/api/open-path` — opening a file or directory a reply names.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;

use delta_wire::rest::{WireOpenPathRequest, WireOpenablePathResponse};

use crate::state::AppState;

use super::ApiError;

/// Query parameters for `GET /api/open-path`, the fields of
/// [`WireOpenPathRequest`].
#[derive(Debug, Deserialize)]
pub(crate) struct OpenPathQuery {
    path: String,
    #[serde(default)]
    base: Option<String>,
}

/// `GET /api/open-path` — whether [`open_path`] would open `path`, so that the
/// browser offers it only where it works. A blank `path` is a `400`.
pub(crate) async fn openable_path(
    State(state): State<AppState>,
    Query(query): Query<OpenPathQuery>,
) -> Result<Json<WireOpenablePathResponse>, ApiError> {
    let found = state
        .interactor()
        .openable_path(require_path(&query.path)?, query.base.as_deref())
        .await?;
    Ok(Json(WireOpenablePathResponse {
        openable: found.is_some(),
    }))
}

/// `POST /api/open-path` — open a path with the operating system's default
/// application, on the machine the server runs on.
///
/// The path comes out of an agent's prose, so anything the default application
/// would run rather than show is refused: `400` with code
/// `open_path_not_openable`, as for a path where nothing is. A failure of the
/// opener itself is a `500` with the codes of `POST /api/open-cwd`.
pub(crate) async fn open_path(
    State(state): State<AppState>,
    Json(req): Json<WireOpenPathRequest>,
) -> Result<StatusCode, ApiError> {
    state
        .interactor()
        .open_path(require_path(&req.path)?, req.base.as_deref())
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

fn require_path(path: &str) -> Result<&str, ApiError> {
    match path.trim() {
        "" => Err(ApiError::BadRequest(
            "`path` must be a non-blank string".to_owned(),
        )),
        path => Ok(path),
    }
}
