//! The board API (`/board/*`): how an agent reads and changes the boards in its
//! session's working directory.
//!
//! A board is a diagram of boxes and arrows saved as a `.board.json` file in
//! the user's repository (its model is [`delta_model::Board`], its file format
//! the `board-file` crate). Every request here arrives through
//! [`crate::board_auth_guard`], which has already matched the request's board
//! token to a session; a handler reads that session's working directory from
//! the store and never reaches outside it:
//!
//! - a board is named by a path relative to the working directory, checked by
//!   [`BoardPath::parse`] before anything is opened, and then component by
//!   component on disk so that no symbolic link is followed (`board_target`);
//! - `board_file::write` refuses to write through a symbolic link, as the
//!   last line of defense rather than the only one.
//!
//! A change holds the board file's lock ([`BoardLocks`]) across its read,
//! apply and write, so two callers changing one board at once lose neither
//! change. Reads take no lock: a write replaces the file atomically, so a
//! reader sees the old board or the new one.
//!
//! Filesystem work runs on the blocking pool. Failures are rendered by
//! [`BoardApiError`], in the server's error shape with board-specific details.

mod apply_board_ops;
pub(crate) use apply_board_ops::apply_board_ops;
mod board_api_error;
use board_api_error::BoardApiError;
mod board_listing;
mod board_locks;
pub(crate) use board_locks::BoardLocks;
mod board_path;
use board_path::BoardPath;
mod board_presence;
mod board_query;
mod board_target;
mod create_board;
pub(crate) use create_board::create_board;
mod get_board;
pub(crate) use get_board::get_board;
mod list_boards;
pub(crate) use list_boards::list_boards;
mod path_rule;
use path_rule::PathRule;
mod read_problem;
mod session_root;
mod uuid_id_mint;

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
