//! `POST /board/board/threads?path=…` — the agent starts a comment thread.

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_model::{CommentAuthor, CommentTarget, CommentThreadId};
use delta_usecase::{CommentThreadStore, NewComment};
use delta_wire::board_api::{WireCommentThread, WireStartCommentThreadRequest};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_threads::{comment_body, read_thread};
use super::get_board::read_board_model_in;
use super::session_root::token_session_root;
use super::uuid_id_mint::UuidIdMint;
use super::BoardApiError;

/// How many minted thread ids are tried before giving up: each is 32 random
/// bits, so a second is all but never needed.
const MAX_MINT_ATTEMPTS: usize = 8;

/// `POST /board/board/threads?path=…` — start a thread on a node or edge of
/// the board at `path` with the agent's first comment, answering the thread.
///
/// A body that is empty or too long is refused (`422`, `comment_refused`), as
/// is a node or edge the board does not have (`unknown_node` /
/// `unknown_edge`, as an operation naming it is refused).
pub(crate) async fn start_comment_thread(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireStartCommentThreadRequest>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let body = comment_body(request.body)?;
    let root = token_session_root(&state, &session).await?;
    let (board, _) = read_board_model_in(root, &query.path).await?;
    let target = CommentTarget::from(request.target);
    target
        .mention_on(&board)
        .map_err(BoardApiError::CommentTarget)?;
    let first = NewComment {
        author: CommentAuthor::Agent,
        session_id: &session.0,
        body: &body,
    };
    for _ in 0..MAX_MINT_ATTEMPTS {
        let thread_id = CommentThreadId::mint(&mut UuidIdMint);
        let started = state
            .interactor()
            .store()
            .start_comment_thread(&board.id, &thread_id, &target, first)
            .await
            .map_err(|source| BoardApiError::CommentStore {
                board: board.id.clone(),
                source,
            })?;
        if started {
            return Ok(Json(read_thread(&state, &board, thread_id).await?));
        }
    }
    Err(BoardApiError::ThreadIdsExhausted {
        attempts: MAX_MINT_ATTEMPTS,
    })
}
