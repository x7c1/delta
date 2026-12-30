//! `GET /api/sessions/{id}/boards` — the browser's listing of a session's
//! boards.

use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;

use delta_usecase::SessionId;

use crate::state::AppState;

use super::entity_tag::{entity_tag, is_named_by};
use super::list_boards::list_boards_in;
use super::session_root::named_session_root;
use super::BoardApiError;

/// `GET /api/sessions/{id}/boards` — the boards in the session's working
/// directory, listed as `GET /board/boards` lists them, with the listing's
/// version also in the `ETag` header.
///
/// It differs from the agent's listing in how it finds the session: by the id
/// in the path, behind the per-run bearer token, rather than by a board token;
/// and in that a request whose `If-None-Match` names the current version is
/// answered `304` with no body, so a pane revalidating a listing that has not
/// changed is sent no listing.
pub(crate) async fn list_session_boards(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, BoardApiError> {
    let root = named_session_root(&state, SessionId::from(id)).await?;
    let listing = list_boards_in(&state, root).await?;
    let etag = entity_tag(&listing.version);
    if is_named_by(&headers, &listing.version) {
        return Ok((StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response());
    }
    Ok(([(header::ETAG, etag)], Json(listing)).into_response())
}
