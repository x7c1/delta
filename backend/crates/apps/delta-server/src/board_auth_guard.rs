//! A board-token guard, applied to the board API (`/board/*`).
//!
//! The board API is how an agent reads and changes the boards in its session's
//! working directory. The agent must not hold the per-run bearer token — with
//! it, it could call `/api/*` and answer its own permission requests — so the
//! board API takes a credential of its own: a board token, minted per session
//! (see [`crate::board_tokens`]). This guard requires one, presented as
//! `Authorization: Bearer <board token>`, on every `/board/*` request, and
//! refuses the request with `401` when it is missing or unknown. It then hands
//! the handler the session the token was minted for, as a [`BoardSession`]
//! request extension, so a handler can only ever reach that session's working
//! directory.
//!
//! ## Scope
//!
//! Only `/board/*` is guarded here; every other path passes straight through.
//! The bearer guard ([`crate::auth_guard`]) exempts `/board/*` in turn, so the
//! two credentials never overlap: a board token opens no `/api/*` route, and
//! the per-run bearer token opens no `/board/*` route. The Origin/Host guard
//! ([`crate::origin_guard`]) still covers `/board/*`.

use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use delta_usecase::SessionId;

use crate::state::AppState;

/// The path prefix of the board API, which this guard covers and the bearer
/// guard exempts.
pub(crate) const BOARD_PATH_PREFIX: &str = "/board/";

/// The session a `/board/*` request's token was minted for, set by [`guard`]
/// as a request extension for the handler to read.
#[derive(Debug, Clone)]
pub(crate) struct BoardSession(pub(crate) SessionId);

/// Rejects a `/board/*` request that does not present a board token in its
/// `Authorization: Bearer` header, and records the token's session on one
/// that does. Every other path is passed straight to `next`.
pub(crate) async fn guard(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    if !request.uri().path().starts_with(BOARD_PATH_PREFIX) {
        return next.run(request).await;
    }

    let session = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .and_then(|token| state.board_tokens().session_of(token));
    let Some(session) = session else {
        return StatusCode::UNAUTHORIZED.into_response();
    };

    request.extensions_mut().insert(BoardSession(session));
    next.run(request).await
}
