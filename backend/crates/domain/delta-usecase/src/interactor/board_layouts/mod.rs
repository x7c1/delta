//! Board-layout use cases: read and keep the last layout the board pane drew
//! a board with, so a reload draws the same picture.
//!
//! The layout is the pane's own data. Delta keeps it opaque: it checks only
//! that it is a JSON object no larger than [`MAX_BOARD_LAYOUT_BYTES`] and that
//! the `engine` naming it is a short non-blank string, and never reads either.
//! Keeping the checks here rather than at the transport holds every caller to
//! the same contract, as the prompt-template registry does.

#[cfg(test)]
mod tests;

use delta_model::{BoardId, BoardLayout};
use serde_json::Value;

use crate::error::{Error, Result};
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};

/// The largest layout kept, in bytes of its JSON text.
pub const MAX_BOARD_LAYOUT_BYTES: usize = 256 * 1024;

/// The longest `engine` kept, in bytes.
pub const MAX_BOARD_LAYOUT_ENGINE_BYTES: usize = 64;

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// The layout kept for `board_id`, or `None` when none is.
    pub async fn board_layout(&self, board_id: &BoardId) -> Result<Option<BoardLayout>> {
        self.store.board_layout(board_id).await
    }

    /// Keep `layout`, produced by `engine`, as the layout of `board_id`,
    /// replacing any kept before: the last write wins. Refused with
    /// [`Error::InvalidBoardLayout`] when `engine` is blank or longer than
    /// [`MAX_BOARD_LAYOUT_ENGINE_BYTES`], or `layout` is not a JSON object or
    /// its JSON text is longer than [`MAX_BOARD_LAYOUT_BYTES`].
    ///
    /// Whether a board with that id exists is not checked: the pane saves only
    /// the layout of a board it has just read.
    pub async fn save_board_layout(
        &self,
        board_id: &BoardId,
        engine: &str,
        layout: &Value,
    ) -> Result<()> {
        let text = checked_layout(engine, layout)?;
        self.store.put_board_layout(board_id, engine, &text).await
    }
}

/// The JSON text of `layout` to keep, once `engine` and `layout` pass the
/// checks [`InteractorCore::save_board_layout`] lists.
fn checked_layout(engine: &str, layout: &Value) -> Result<String> {
    if engine.trim().is_empty() {
        return Err(Error::InvalidBoardLayout(
            "a board layout must have a non-blank `engine`".to_owned(),
        ));
    }
    if engine.len() > MAX_BOARD_LAYOUT_ENGINE_BYTES {
        return Err(Error::InvalidBoardLayout(format!(
            "a board layout's `engine` is at most {MAX_BOARD_LAYOUT_ENGINE_BYTES} bytes"
        )));
    }
    if !layout.is_object() {
        return Err(Error::InvalidBoardLayout(
            "a board layout's `layout` must be a JSON object".to_owned(),
        ));
    }
    let text = layout.to_string();
    if text.len() > MAX_BOARD_LAYOUT_BYTES {
        return Err(Error::InvalidBoardLayout(format!(
            "a board layout's `layout` is {} bytes of JSON, over the limit of \
             {MAX_BOARD_LAYOUT_BYTES}",
            text.len()
        )));
    }
    Ok(text)
}
