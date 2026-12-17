//! `GET /api/sessions/{id}/board?path=…` — the browser's read of one of a
//! session's boards.

use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;

use delta_usecase::SessionId;

use crate::state::AppState;

use super::board_query::BoardQuery;
use super::get_board::read_board_in;
use super::session_root::named_session_root;
use super::BoardApiError;

/// `GET /api/sessions/{id}/board?path=…` — the board at `path` in the
/// session's working directory, as `GET /board/board` answers it, with its
/// revision also in the `ETag` header. It finds the session by the id in the
/// path, behind the per-run bearer token, rather than by a board token.
///
/// A request whose `If-None-Match` names the current revision is answered
/// `304` with no body, so a pane revalidating a board that has not changed
/// is sent no board.
pub(crate) async fn get_session_board(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
    headers: HeaderMap,
) -> Result<Response, BoardApiError> {
    let root = named_session_root(&state, SessionId::from(id)).await?;
    let response = read_board_in(root, &query.path).await?;
    let etag = entity_tag(&response.revision);
    if headers
        .get_all(header::IF_NONE_MATCH)
        .iter()
        .any(|value| matches_revision(value, &response.revision))
    {
        return Ok((StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response());
    }
    Ok(([(header::ETAG, etag)], Json(response)).into_response())
}

/// The `ETag` header value of `revision`: the revision as a strong entity
/// tag, in the double quotes HTTP requires.
fn entity_tag(revision: &str) -> HeaderValue {
    HeaderValue::from_str(&format!("\"{revision}\""))
        .expect("a revision is hex digits, which are valid in a header value")
}

/// Whether an `If-None-Match` header value names `revision`: one of its
/// comma-separated entity tags equals it, with or without the quotes and a
/// weak `W/` prefix, or it is `*`.
fn matches_revision(value: &HeaderValue, revision: &str) -> bool {
    let Ok(value) = value.to_str() else {
        return false;
    };
    value.split(',').map(str::trim).any(|tag| {
        if tag == "*" {
            return true;
        }
        let tag = tag.strip_prefix("W/").unwrap_or(tag);
        let tag = tag
            .strip_prefix('"')
            .and_then(|tag| tag.strip_suffix('"'))
            .unwrap_or(tag);
        tag == revision
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matches(value: &str) -> bool {
        matches_revision(&HeaderValue::from_str(value).unwrap(), "abc123")
    }

    #[test]
    fn if_none_match_names_the_revision_in_any_of_its_spellings() {
        assert!(matches("\"abc123\""));
        assert!(matches("abc123"));
        assert!(matches("W/\"abc123\""));
        assert!(matches("\"old\", \"abc123\""));
        assert!(matches("*"));
    }

    #[test]
    fn if_none_match_of_another_revision_does_not_match() {
        assert!(!matches("\"old\""));
        assert!(!matches("\"abc1234\""));
        assert!(!matches(""));
    }
}
