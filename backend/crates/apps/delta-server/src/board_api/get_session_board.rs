//! `GET /api/sessions/{id}/board?path=…` — the browser's read of one of a
//! session's boards.

use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;

use delta_usecase::SessionId;
use delta_wire::board_api::{WireBoard, WireBoardResponse};

use crate::state::AppState;

use super::board_query::BoardQuery;
use super::entity_tag::{entity_tag, is_named_by};
use super::get_board::read_board_model_in;
use super::seen_boards::note_seen;
use super::session_root::named_session_root;
use super::BoardApiError;

/// `GET /api/sessions/{id}/board?path=…` — the board at `path` in the
/// session's working directory, as `GET /board/board` answers it, with its
/// revision also in the `ETag` header. It finds the session by the id in the
/// path, behind the per-run bearer token, rather than by a board token.
///
/// A request whose `If-None-Match` names the current revision is answered
/// `304` with no body, so a pane revalidating a board that has not changed
/// is sent no board. Either way the board's id is recorded as seen.
pub(crate) async fn get_session_board(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
    headers: HeaderMap,
) -> Result<Response, BoardApiError> {
    let root = named_session_root(&state, SessionId::from(id)).await?;
    let (board, revision) = read_board_model_in(root, &query.path).await?;
    note_seen(&state, std::slice::from_ref(&board.id)).await;
    let etag = entity_tag(&revision);
    if is_named_by(&headers, &revision) {
        return Ok((StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response());
    }
    let response = WireBoardResponse {
        board: WireBoard::from(&board),
        revision,
        unread_changes: None,
        awaiting_replies: None,
    };
    Ok(([(header::ETAG, etag)], Json(response)).into_response())
}
