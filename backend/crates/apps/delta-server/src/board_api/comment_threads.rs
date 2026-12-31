//! What the comment-thread endpoints share: which of a board's threads are
//! shown, one thread read, and the list, start, read, reply and mark-read
//! that the agent's `/board/board/threads…` and the browser's
//! `/api/sessions/{id}/board/threads…` both run, differing only in how they
//! find the session and who writes; and the resolve and reopen that only the
//! browser's run.
//!
//! A thread is not deleted when its target leaves the board, since the
//! same board can differ between worktrees and branches; so every read checks
//! the target against the board as read now, and leaves out a thread whose
//! target is not on it.

use std::path::PathBuf;

use delta_model::{
    Board, BoardIndex, CommentAuthor, CommentBody, CommentTarget, CommentTargetMention,
    CommentThreadId,
};
use delta_usecase::{
    CommentThreadRead, CommentThreadStore, CommentThreadSummary, NewComment, SessionEvent,
    SessionId,
};
use delta_wire::board_api::{WireCommentRequest, WireCommentThread, WireStartCommentThreadRequest};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_target::read_existing;
use super::session_root::{named_session_root, token_session_root};
use super::uuid_id_mint::UuidIdMint;
use super::{run_blocking, BoardApiError, BoardPath};

/// How many minted thread ids are tried before giving up: each is 32 random
/// bits, so a second is all but never needed.
const MAX_MINT_ATTEMPTS: usize = 8;

/// The comment threads of a session's boards as one caller reaches them: the
/// session a request acts for, that session's working directory, and who
/// writes the comments it adds.
pub(super) struct CommentThreads {
    session: SessionId,
    root: PathBuf,
    author: CommentAuthor,
}

/// A board read for a comment request: the model, and its path as the
/// request named it.
struct ReadBoard {
    board: Board,
    path: BoardPath,
}

impl CommentThreads {
    /// The agent's, for the session its board token was minted for.
    pub(super) async fn for_agent(
        state: &AppState,
        session: BoardSession,
    ) -> Result<CommentThreads, BoardApiError> {
        let root = token_session_root(state, &session).await?;
        Ok(CommentThreads {
            session: session.0,
            root,
            author: CommentAuthor::Agent,
        })
    }

    /// The person's, for the session the browser named in the path.
    pub(super) async fn for_person(
        state: &AppState,
        session: SessionId,
    ) -> Result<CommentThreads, BoardApiError> {
        let root = named_session_root(state, session.clone()).await?;
        Ok(CommentThreads {
            session,
            root,
            author: CommentAuthor::Person,
        })
    }

    /// The threads of the board at `raw_path` that are shown, as
    /// [`shown_threads`] orders them.
    pub(super) async fn list(
        &self,
        state: &AppState,
        raw_path: &str,
    ) -> Result<Vec<(CommentThreadSummary, CommentTargetMention)>, BoardApiError> {
        let read = self.read_board(raw_path).await?;
        shown_threads(state, &read.board).await
    }

    /// The thread `thread_id` of the board at `raw_path`, as [`read_thread`]
    /// answers it.
    pub(super) async fn read(
        &self,
        state: &AppState,
        raw_path: &str,
        thread_id: String,
    ) -> Result<WireCommentThread, BoardApiError> {
        let read = self.read_board(raw_path).await?;
        read_thread(state, &read.board, thread_id.into()).await
    }

    /// [`read`](Self::read) from the newest comment the agent of this
    /// caller's session wrote in the thread on.
    pub(super) async fn read_from_own_last(
        &self,
        state: &AppState,
        raw_path: &str,
        thread_id: String,
    ) -> Result<WireCommentThread, BoardApiError> {
        let read = self.read_board(raw_path).await?;
        let (thread, target) = find_thread(state, &read.board, thread_id.into()).await?;
        let earlier = thread.comments_before_last_of_agent(&self.session);
        Ok(WireCommentThread::of(&thread, &target).without_earlier(earlier))
    }

    /// Start a thread on `request`'s target on the board at `raw_path`
    /// with this caller's first comment, answering the thread.
    ///
    /// A body that is empty or too long is refused (`422`,
    /// `comment_refused`), as is a node, edge, lane or group the board does not
    /// have (with the kind an operation naming it is refused with, such as
    /// `unknown_node`).
    pub(super) async fn start(
        &self,
        state: &AppState,
        raw_path: &str,
        request: WireStartCommentThreadRequest,
    ) -> Result<WireCommentThread, BoardApiError> {
        let body = comment_body(request.body)?;
        let read = self.read_board(raw_path).await?;
        let board = &read.board;
        let target = CommentTarget::from(request.target);
        target
            .mention_on(board)
            .map_err(BoardApiError::CommentTarget)?;
        for _ in 0..MAX_MINT_ATTEMPTS {
            let thread_id = CommentThreadId::mint(&mut UuidIdMint);
            let started = state
                .interactor()
                .store()
                .start_comment_thread(&board.id, &thread_id, &target, self.comment(&body))
                .await
                .map_err(|source| comment_store(board, source))?;
            if started {
                self.announce(state, &read.path, &thread_id);
                return read_thread(state, board, thread_id).await;
            }
        }
        Err(BoardApiError::ThreadIdsExhausted {
            attempts: MAX_MINT_ATTEMPTS,
        })
    }

    /// Add this caller's reply to the end of the thread `thread_id` of the
    /// board at `raw_path`, answering the thread. The agent's reply reopens
    /// a resolved thread.
    ///
    /// Refused as reading the thread is (`404`) when the board has no such
    /// thread or its target is not on the board now, as starting
    /// one is (`422`) when the body is empty or too long, and with `409`
    /// (`thread_resolved`) when the person replies in a thread they resolved.
    pub(super) async fn reply(
        &self,
        state: &AppState,
        raw_path: &str,
        thread_id: String,
        request: WireCommentRequest,
    ) -> Result<WireCommentThread, BoardApiError> {
        let body = comment_body(request.body)?;
        let read = self.read_board(raw_path).await?;
        let board = &read.board;
        let thread_id = CommentThreadId::from(thread_id);
        // Checks the thread is there and its target still on the board.
        let (thread, _) = find_thread(state, board, thread_id.clone()).await?;
        if thread.resolved && self.author == CommentAuthor::Person {
            return Err(BoardApiError::ThreadResolved(thread_id));
        }
        let added = state
            .interactor()
            .store()
            .add_comment(&board.id, &thread_id, self.comment(&body))
            .await
            .map_err(|source| comment_store(board, source))?;
        if !added {
            return Err(no_such_thread(thread_id));
        }
        self.announce(state, &read.path, &thread_id);
        read_thread(state, board, thread_id).await
    }

    /// Mark the thread `thread_id` of the board at `raw_path` read by the
    /// person up to its newest comment; `404` as reading the thread is.
    pub(super) async fn mark_read(
        &self,
        state: &AppState,
        raw_path: &str,
        thread_id: String,
    ) -> Result<(), BoardApiError> {
        let read = self.read_board(raw_path).await?;
        let board = &read.board;
        let thread_id = CommentThreadId::from(thread_id);
        read_thread(state, board, thread_id.clone()).await?;
        let marked = state
            .interactor()
            .store()
            .mark_comment_thread_read(&board.id, &thread_id)
            .await
            .map_err(|source| comment_store(board, source))?;
        if !marked {
            return Err(no_such_thread(thread_id));
        }
        self.announce(state, &read.path, &thread_id);
        Ok(())
    }

    /// Resolve the thread `thread_id` of the board at `raw_path`
    /// (`resolved`), or reopen it, answering the thread; `404` as reading the
    /// thread is. Only the person's routes run it: the agent cannot put a
    /// thread away before the person has read its answer.
    pub(super) async fn set_resolved(
        &self,
        state: &AppState,
        raw_path: &str,
        thread_id: String,
        resolved: bool,
    ) -> Result<WireCommentThread, BoardApiError> {
        let read = self.read_board(raw_path).await?;
        let board = &read.board;
        let thread_id = CommentThreadId::from(thread_id);
        read_thread(state, board, thread_id.clone()).await?;
        let changed = state
            .interactor()
            .store()
            .set_comment_thread_resolved(&board.id, &thread_id, resolved)
            .await
            .map_err(|source| comment_store(board, source))?;
        if !changed {
            return Err(no_such_thread(thread_id));
        }
        self.announce(state, &read.path, &thread_id);
        read_thread(state, board, thread_id).await
    }

    /// The board at `raw_path` below the working directory.
    async fn read_board(&self, raw_path: &str) -> Result<ReadBoard, BoardApiError> {
        let path = BoardPath::parse(raw_path).map_err(BoardApiError::Path)?;
        let root = self.root.clone();
        let (board, _) = {
            let path = path.clone();
            run_blocking(move || read_existing(&root, &path)).await?
        };
        Ok(ReadBoard { board, path })
    }

    /// `body` as this caller's comment, written from its session.
    fn comment<'a>(&'a self, body: &'a CommentBody) -> NewComment<'a> {
        NewComment {
            author: self.author,
            session_id: &self.session,
            body,
        }
    }

    /// Announce a write to the thread `thread_id` of the board at `path` as
    /// [`SessionEvent::BoardCommentsChanged`], for this caller's session.
    fn announce(&self, state: &AppState, path: &BoardPath, thread_id: &CommentThreadId) {
        state.broadcast([SessionEvent::BoardCommentsChanged {
            session_id: self.session.clone(),
            path: path.as_str().to_owned(),
            thread_id: thread_id.clone(),
        }]);
    }
}

/// The threads of `board` whose target it has now, each with that target
/// as the board names it: those awaiting the agent's reply first, then each
/// group the one written in most recently first.
pub(super) async fn shown_threads(
    state: &AppState,
    board: &Board,
) -> Result<Vec<(CommentThreadSummary, CommentTargetMention)>, BoardApiError> {
    let threads = state
        .interactor()
        .store()
        .comment_threads(&board.id)
        .await
        .map_err(|source| comment_store(board, source))?;
    // One index per listing, so that resolving every thread's target is
    // linear in threads, nodes, edges, lanes and groups rather than their
    // product.
    let index = BoardIndex::new(board);
    let mut shown: Vec<(CommentThreadSummary, CommentTargetMention)> = threads
        .into_iter()
        .filter_map(|thread| {
            let target = thread.target.mention_in(&index)?;
            Some((thread, target))
        })
        .collect();
    // Stable, so both the awaiting and the other threads keep the store's
    // most-recent-first order.
    shown.sort_by_key(|(thread, _)| !thread.awaits_reply());
    Ok(shown)
}

/// The thread `thread_id` of `board` with all its comments; `404` when the
/// board has no such thread, or the thread's target is not on it now.
async fn read_thread(
    state: &AppState,
    board: &Board,
    thread_id: CommentThreadId,
) -> Result<WireCommentThread, BoardApiError> {
    let (thread, target) = find_thread(state, board, thread_id).await?;
    Ok(WireCommentThread::of(&thread, &target))
}

/// The thread `thread_id` of `board` and its target as the board names it,
/// refused as [`read_thread`] says.
async fn find_thread(
    state: &AppState,
    board: &Board,
    thread_id: CommentThreadId,
) -> Result<(CommentThreadRead, CommentTargetMention), BoardApiError> {
    let thread = state
        .interactor()
        .store()
        .comment_thread(&board.id, &thread_id)
        .await
        .map_err(|source| comment_store(board, source))?
        .ok_or_else(|| no_such_thread(thread_id.clone()))?;
    let target = thread
        .target
        .mention(board)
        .ok_or(BoardApiError::ThreadNotFound {
            thread: thread_id,
            detail: "what it is about is not on the board",
        })?;
    Ok((thread, target))
}

/// `text` as a comment's body, or the `422` it is refused with.
fn comment_body(text: String) -> Result<CommentBody, BoardApiError> {
    CommentBody::parse(text).map_err(BoardApiError::CommentBody)
}

/// The `404` for a thread the board does not have.
fn no_such_thread(thread: CommentThreadId) -> BoardApiError {
    BoardApiError::ThreadNotFound {
        thread,
        detail: "the board has no such thread",
    }
}

/// The `500` for a failure of the store holding `board`'s threads.
fn comment_store(board: &Board, source: delta_usecase::Error) -> BoardApiError {
    BoardApiError::CommentStore {
        board: board.id.clone(),
        source,
    }
}
