//! What the discussion endpoints share: which of a board's discussions are
//! shown, one discussion read, and the list, start, read, reply and mark-read
//! that the agent's `/board/board/discussions…` and the browser's
//! `/api/sessions/{id}/board/discussions…` both run, differing only in how they
//! find the session and who writes; and the resolve and reopen that only the
//! browser's run.
//!
//! A discussion is not deleted when its target leaves the board, since the
//! same board can differ between worktrees and branches; so every read checks
//! the target against the board as read now, and leaves out a discussion whose
//! target is not on it.

use std::path::PathBuf;

use delta_model::{
    Board, BoardIndex, CommentAuthor, CommentBody, CommentTarget, CommentTargetMention,
    DiscussionId,
};
use delta_usecase::{
    DiscussionRead, DiscussionStore, DiscussionSummary, NewComment, SessionEvent, SessionId,
};
use delta_wire::board_api::{WireCommentRequest, WireDiscussion, WireStartDiscussionRequest};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_target::read_existing;
use super::session_root::{named_session_root, token_session_root};
use super::uuid_id_mint::UuidIdMint;
use super::{run_blocking, BoardApiError, BoardPath};

/// How many minted discussion ids are tried before giving up: each is 32 random
/// bits, so a second is all but never needed.
const MAX_MINT_ATTEMPTS: usize = 8;

/// The discussions of a session's boards as one caller reaches them: the
/// session a request acts for, that session's working directory, and who
/// writes the comments it adds.
pub(super) struct Discussions {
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

impl Discussions {
    /// The agent's, for the session its board token was minted for.
    pub(super) async fn for_agent(
        state: &AppState,
        session: BoardSession,
    ) -> Result<Discussions, BoardApiError> {
        let root = token_session_root(state, &session).await?;
        Ok(Discussions {
            session: session.0,
            root,
            author: CommentAuthor::Agent,
        })
    }

    /// The person's, for the session the browser named in the path.
    pub(super) async fn for_person(
        state: &AppState,
        session: SessionId,
    ) -> Result<Discussions, BoardApiError> {
        let root = named_session_root(state, session.clone()).await?;
        Ok(Discussions {
            session,
            root,
            author: CommentAuthor::Person,
        })
    }

    /// The discussions of the board at `raw_path` that are shown, as
    /// [`shown_discussions`] orders them.
    pub(super) async fn list(
        &self,
        state: &AppState,
        raw_path: &str,
    ) -> Result<Vec<(DiscussionSummary, CommentTargetMention)>, BoardApiError> {
        let read = self.read_board(raw_path).await?;
        shown_discussions(state, &read.board).await
    }

    /// The discussion `discussion_id` of the board at `raw_path`, as
    /// [`read_discussion`] answers it.
    pub(super) async fn read(
        &self,
        state: &AppState,
        raw_path: &str,
        discussion_id: String,
    ) -> Result<WireDiscussion, BoardApiError> {
        let read = self.read_board(raw_path).await?;
        read_discussion(state, &read.board, discussion_id.into()).await
    }

    /// [`read`](Self::read) from the newest comment the agent of this
    /// caller's session wrote in the discussion on.
    pub(super) async fn read_from_own_last(
        &self,
        state: &AppState,
        raw_path: &str,
        discussion_id: String,
    ) -> Result<WireDiscussion, BoardApiError> {
        let read = self.read_board(raw_path).await?;
        let (discussion, target) =
            find_discussion(state, &read.board, discussion_id.into()).await?;
        let earlier = discussion.comments_before_last_of_agent(&self.session);
        Ok(WireDiscussion::of(&discussion, &target).without_earlier(earlier))
    }

    /// Start a discussion on `request`'s target on the board at `raw_path`
    /// with this caller's first comment, answering the discussion.
    ///
    /// A body that is empty or too long is refused (`422`,
    /// `comment_refused`), as is a node, edge, lane or group the board does not
    /// have (with the kind an operation naming it is refused with, such as
    /// `unknown_node`).
    pub(super) async fn start(
        &self,
        state: &AppState,
        raw_path: &str,
        request: WireStartDiscussionRequest,
    ) -> Result<WireDiscussion, BoardApiError> {
        let body = comment_body(request.body)?;
        let read = self.read_board(raw_path).await?;
        let board = &read.board;
        let target = CommentTarget::from(request.target);
        target
            .mention_on(board)
            .map_err(BoardApiError::CommentTarget)?;
        for _ in 0..MAX_MINT_ATTEMPTS {
            let discussion_id = DiscussionId::mint(&mut UuidIdMint);
            let started = state
                .interactor()
                .store()
                .start_discussion(&board.id, &discussion_id, &target, self.comment(&body))
                .await
                .map_err(|source| comment_store(board, source))?;
            if started {
                self.announce(state, &read.path, &discussion_id);
                return read_discussion(state, board, discussion_id).await;
            }
        }
        Err(BoardApiError::DiscussionIdsExhausted {
            attempts: MAX_MINT_ATTEMPTS,
        })
    }

    /// Add this caller's reply to the end of the discussion `discussion_id` of
    /// the board at `raw_path`, answering the discussion. The agent's reply
    /// reopens a resolved discussion.
    ///
    /// Refused as reading the discussion is (`404`) when the board has no such
    /// discussion or its target is not on the board now, as starting
    /// one is (`422`) when the body is empty or too long, and with `409`
    /// (`discussion_resolved`) when the person replies in a discussion they
    /// resolved.
    pub(super) async fn reply(
        &self,
        state: &AppState,
        raw_path: &str,
        discussion_id: String,
        request: WireCommentRequest,
    ) -> Result<WireDiscussion, BoardApiError> {
        let body = comment_body(request.body)?;
        let read = self.read_board(raw_path).await?;
        let board = &read.board;
        let discussion_id = DiscussionId::from(discussion_id);
        // Checks the discussion is there and its target still on the board.
        let (discussion, _) = find_discussion(state, board, discussion_id.clone()).await?;
        if discussion.resolved && self.author == CommentAuthor::Person {
            return Err(BoardApiError::DiscussionResolved(discussion_id));
        }
        let added = state
            .interactor()
            .store()
            .add_comment(&board.id, &discussion_id, self.comment(&body))
            .await
            .map_err(|source| comment_store(board, source))?;
        if !added {
            return Err(no_such_discussion(discussion_id));
        }
        self.announce(state, &read.path, &discussion_id);
        read_discussion(state, board, discussion_id).await
    }

    /// Mark the discussion `discussion_id` of the board at `raw_path` read by
    /// the person up to its newest comment; `404` as reading the discussion is.
    pub(super) async fn mark_read(
        &self,
        state: &AppState,
        raw_path: &str,
        discussion_id: String,
    ) -> Result<(), BoardApiError> {
        let read = self.read_board(raw_path).await?;
        let board = &read.board;
        let discussion_id = DiscussionId::from(discussion_id);
        read_discussion(state, board, discussion_id.clone()).await?;
        let marked = state
            .interactor()
            .store()
            .mark_discussion_read(&board.id, &discussion_id)
            .await
            .map_err(|source| comment_store(board, source))?;
        if !marked {
            return Err(no_such_discussion(discussion_id));
        }
        self.announce(state, &read.path, &discussion_id);
        Ok(())
    }

    /// Resolve the discussion `discussion_id` of the board at `raw_path`
    /// (`resolved`), or reopen it, answering the discussion; `404` as reading
    /// the discussion is. Only the person's routes run it: the agent cannot put
    /// a discussion away before the person has read its answer.
    pub(super) async fn set_resolved(
        &self,
        state: &AppState,
        raw_path: &str,
        discussion_id: String,
        resolved: bool,
    ) -> Result<WireDiscussion, BoardApiError> {
        let read = self.read_board(raw_path).await?;
        let board = &read.board;
        let discussion_id = DiscussionId::from(discussion_id);
        read_discussion(state, board, discussion_id.clone()).await?;
        let changed = state
            .interactor()
            .store()
            .set_discussion_resolved(&board.id, &discussion_id, resolved)
            .await
            .map_err(|source| comment_store(board, source))?;
        if !changed {
            return Err(no_such_discussion(discussion_id));
        }
        self.announce(state, &read.path, &discussion_id);
        read_discussion(state, board, discussion_id).await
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

    /// Announce a write to the discussion `discussion_id` of the board at
    /// `path` as [`SessionEvent::BoardCommentsChanged`], for this caller's
    /// session.
    fn announce(&self, state: &AppState, path: &BoardPath, discussion_id: &DiscussionId) {
        state.broadcast([SessionEvent::BoardCommentsChanged {
            session_id: self.session.clone(),
            path: path.as_str().to_owned(),
            discussion_id: discussion_id.clone(),
        }]);
    }
}

/// The discussions of `board` whose target it has now, each with that target
/// as the board names it: those awaiting the agent's reply first, then each
/// group the one written in most recently first.
pub(super) async fn shown_discussions(
    state: &AppState,
    board: &Board,
) -> Result<Vec<(DiscussionSummary, CommentTargetMention)>, BoardApiError> {
    let discussions = state
        .interactor()
        .store()
        .discussions(&board.id)
        .await
        .map_err(|source| comment_store(board, source))?;
    // One index per listing, so that resolving every discussion's target is
    // linear in discussions, nodes, edges, lanes and groups rather than their
    // product.
    let index = BoardIndex::new(board);
    let mut shown: Vec<(DiscussionSummary, CommentTargetMention)> = discussions
        .into_iter()
        .filter_map(|discussion| {
            let target = discussion.target.mention_in(&index)?;
            Some((discussion, target))
        })
        .collect();
    // Stable, so both the awaiting and the other discussions keep the store's
    // most-recent-first order.
    shown.sort_by_key(|(discussion, _)| !discussion.awaits_reply());
    Ok(shown)
}

/// The discussion `discussion_id` of `board` with all its comments; `404` when
/// the board has no such discussion, or the discussion's target is not on it
/// now.
async fn read_discussion(
    state: &AppState,
    board: &Board,
    discussion_id: DiscussionId,
) -> Result<WireDiscussion, BoardApiError> {
    let (discussion, target) = find_discussion(state, board, discussion_id).await?;
    Ok(WireDiscussion::of(&discussion, &target))
}

/// The discussion `discussion_id` of `board` and its target as the board names
/// it, refused as [`read_discussion`] says.
async fn find_discussion(
    state: &AppState,
    board: &Board,
    discussion_id: DiscussionId,
) -> Result<(DiscussionRead, CommentTargetMention), BoardApiError> {
    let discussion = state
        .interactor()
        .store()
        .discussion(&board.id, &discussion_id)
        .await
        .map_err(|source| comment_store(board, source))?
        .ok_or_else(|| no_such_discussion(discussion_id.clone()))?;
    let target = discussion
        .target
        .mention(board)
        .ok_or(BoardApiError::DiscussionNotFound {
            discussion: discussion_id,
            detail: "what it is about is not on the board",
        })?;
    Ok((discussion, target))
}

/// `text` as a comment's body, or the `422` it is refused with.
fn comment_body(text: String) -> Result<CommentBody, BoardApiError> {
    CommentBody::parse(text).map_err(BoardApiError::CommentBody)
}

/// The `404` for a discussion the board does not have.
fn no_such_discussion(discussion: DiscussionId) -> BoardApiError {
    BoardApiError::DiscussionNotFound {
        discussion,
        detail: "the board has no such discussion",
    }
}

/// The `500` for a failure of the store holding `board`'s discussions.
fn comment_store(board: &Board, source: delta_usecase::Error) -> BoardApiError {
    BoardApiError::CommentStore {
        board: board.id.clone(),
        source,
    }
}
