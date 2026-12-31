//! The board API (`/board/*`): how an agent reads and changes the boards in its
//! session's working directory — and the browser's endpoints for the same
//! boards (`/api/sessions/{id}/boards`, `/api/sessions/{id}/board`,
//! `/api/sessions/{id}/board/ops` and `/api/sessions/{id}/board/threads…`),
//! through which a person reads and changes them.
//!
//! A board is a diagram of boxes and arrows saved as a `.board.json` file in
//! the user's repository (its model is [`delta_model::Board`], its file format
//! the `board-file` crate). Every `/board/*` request arrives through
//! [`crate::board_auth_guard`], which has already matched the request's board
//! token to a session; a browser request names its session in the path behind
//! the bearer token. Either way the handler reads that session's working
//! directory from the store, through the same code from there on, and never
//! reaches outside it:
//!
//! - a board is named by a path relative to the working directory, checked by
//!   [`BoardPath::parse`] before anything is opened, and then component by
//!   component on disk so that no symbolic link is followed (`board_target`);
//! - `board_file::write` refuses to write through a symbolic link, as the
//!   last line of defense rather than the only one.
//!
//! A board file is deleted (`DELETE /board/board`, and the browser's
//! `DELETE /api/sessions/{id}/board`) under the same lock, and announced on
//! `/ws` as `board_deleted`; only the file goes, never what the store keeps
//! by the board's id. That is kept while the board is still seen somewhere:
//! a listing records the ids of the boards it lists as seen, and a read of a
//! board (`GET /board/board`, `GET /api/sessions/{id}/board`) its id, and the
//! server's start removes what is kept by the ids no one has seen for
//! `delta_usecase::UNSEEN_BOARD_RETENTION_DAYS`.
//!
//! A change holds the board file's lock ([`BoardLocks`]) across its read,
//! apply and write, so two callers changing one board at once lose neither
//! change; every spelling of one file (`Plan.board.json` and
//! `plan.board.json` on a case-insensitive file system) takes the same lock.
//! Reads take no lock: a write replaces the file atomically, so a
//! reader sees the old board or the new one. A read answers the file's
//! revision (a digest of its bytes) and a write the revision it wrote; once a
//! write's lock is released it is announced on `/ws` as `board_changed`, which
//! says whether the agent (`/board/*`) or a person (`/api/*`) made it. What
//! each operation of a written batch did is then recorded by the board's id,
//! and the agent reads a person's operations since it last looked through
//! `GET /board/board/changes`.
//!
//! The agent also holds comment threads about one node, edge, lane or group of a
//! board with a person (`/board/board/threads…`, and the browser's
//! `/api/sessions/{id}/board/threads…`): kept in the store by the board's
//! id, and shown only while their target is on the board as read now.
//! Only the person resolves a thread, which leaves it out of the agent's
//! listing until it is reopened (by the person, or by the agent's reply).
//! Every comment written, and every thread the person marks read, resolves
//! or reopens, is announced on `/ws` as `board_comments_changed`.
//!
//! Filesystem work runs on the blocking pool. Failures are rendered by
//! [`BoardApiError`], in the server's error shape with board-specific details.

mod apply_board_ops;
pub(crate) use apply_board_ops::apply_board_ops;
mod apply_session_board_ops;
pub(crate) use apply_session_board_ops::apply_session_board_ops;
mod board_api_error;
use board_api_error::BoardApiError;
mod board_change;
mod board_listing;
mod board_locks;
pub(crate) use board_locks::BoardLocks;
mod board_path;
use board_path::BoardPath;
mod board_presence;
mod board_query;
mod board_revision;
mod board_target;
mod comment_notice;
mod comment_threads;
mod create_board;
pub(crate) use create_board::create_board;
mod delete_board;
pub(crate) use delete_board::{delete_board, delete_session_board};
mod entity_tag;
mod get_board;
pub(crate) use get_board::get_board;
mod get_board_changes;
pub(crate) use get_board_changes::get_board_changes;
mod get_comment_thread;
pub(crate) use get_comment_thread::get_comment_thread;
mod get_session_board;
pub(crate) use get_session_board::get_session_board;
mod list_boards;
pub(crate) use list_boards::list_boards;
mod list_comment_threads;
pub(crate) use list_comment_threads::list_comment_threads;
mod list_session_boards;
pub(crate) use list_session_boards::list_session_boards;
mod path_rule;
use path_rule::PathRule;
mod read_problem;
mod reply_to_comment_thread;
pub(crate) use reply_to_comment_thread::reply_to_comment_thread;
mod session_comment_threads;
pub(crate) use session_comment_threads::{
    get_session_comment_thread, list_session_comment_threads, mark_session_comment_thread_read,
    reopen_session_comment_thread, reply_to_session_comment_thread, resolve_session_comment_thread,
    start_session_comment_thread,
};
mod seen_boards;
mod session_root;
mod start_comment_thread;
pub(crate) use start_comment_thread::start_comment_thread;
mod uuid_id_mint;
mod walked_boards;

/// Runs `work` on the blocking pool, where filesystem calls belong.
async fn run_blocking<T, F>(work: F) -> Result<T, BoardApiError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, BoardApiError> + Send + 'static,
{
    tokio::task::spawn_blocking(work)
        .await
        .map_err(BoardApiError::TaskAborted)?
}
