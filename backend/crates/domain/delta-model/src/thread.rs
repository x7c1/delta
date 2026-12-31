//! A thread: a subtree of the `to:` reply graph.

use crate::message_uuid::MessageUuid;
use crate::session_id::SessionId;
use crate::thread_id::ThreadId;

/// A thread: a subtree of the `to:` reply graph.
///
/// `main` is the trunk thread. Child threads are created when a user branches
/// off an existing message. A thread is identified by its [`ThreadId`] and
/// knows its parent thread and the message its subtree is rooted at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Thread {
    pub id: ThreadId,
    pub session_id: SessionId,
    pub title: String,
    pub parent_thread_id: Option<ThreadId>,
    /// The message this thread branches from, if any.
    ///
    /// Derived, not stored: the canonical home of the branch edge is
    /// `Message::semantic_parent_uuid`. The store computes this from the
    /// thread's first semantically parented message (or, before that message is
    /// ingested, from the thread's recorded send), so a freshly created thread
    /// reports `None` until its branch send is recorded.
    pub root_message_uuid: Option<MessageUuid>,
    /// The passage this thread was branched from: the locator quote of the
    /// send that opened it, when the person branched from a selection.
    ///
    /// Derived, not stored: the store reads it from the thread's earliest
    /// semantically parented send — the same send [`Self::root_message_uuid`]
    /// falls back to — so a thread branched before this field existed answers
    /// its quote too. `None` for the trunk, for a branch made without a
    /// selection (or with a blank quote), and once the opening send's record
    /// is gone.
    pub locator_quote: Option<String>,
    /// ISO-8601 timestamp.
    pub created_at: String,
    /// The thread's most recent message timestamp (`MAX(message.created_at)`),
    /// ISO-8601, or `None` while the thread has no timestamped message.
    ///
    /// Denormalized onto the thread row and maintained on every message upsert,
    /// so a listing can rank a session's threads by recency without a `MAX` per
    /// thread.
    pub last_activity_at: Option<String>,
}

impl Thread {
    /// The title of a session's trunk thread.
    ///
    /// Every registered session has one thread with this title, created with the
    /// session; when more than one thread carries it (a branch whose prompt
    /// happened to be titled the same), the trunk is the lowest-id one, because
    /// it is created before any branch.
    pub const MAIN_TITLE: &'static str = "main";

    /// The trunk thread among `threads`: the lowest-id thread titled
    /// [`Self::MAIN_TITLE`], or `None` when none is.
    ///
    /// The same rule the store's main-thread lookup applies, so a caller holding
    /// every thread of a session can derive the trunk without asking again.
    pub fn trunk_of<'a>(threads: impl IntoIterator<Item = &'a Thread>) -> Option<&'a Thread> {
        threads
            .into_iter()
            .filter(|thread| thread.title == Self::MAIN_TITLE)
            .min_by_key(|thread| thread.id)
    }
}
