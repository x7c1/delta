//! In-memory [`SessionStore`] fake backing the interactor use-case tests.
//!
//! The fake's state and shared stamps live here; the store's behaviour is
//! split by area into sibling modules (sessions, session history, threads,
//! sends, messages, permissions, subagent launches, launch options, prompt
//! templates, clone roots, board layouts, board changes, discussions, the
//! boards Delta created, the boards seen), with [`session_store`] wiring them into the stores
//! [`SessionStore`] gathers.
//!
//! [`SessionStore`]: crate::ports::SessionStore

mod board_changes;
mod board_layouts;
mod clone_roots;
mod created_boards;
mod discussions;
mod launch_options;
mod messages;
mod permissions;
mod prompt_templates;
mod remembered_panes;
mod seen_boards;
mod sends;
mod session_history;
mod session_store;
mod sessions;
mod subagents;
mod threads;

use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Mutex;

use delta_attribution::SubagentLaunch;
use delta_model::{
    BoardId, BoardLayout, LaunchOption, Message, PermissionRequest, PromptTemplate, Send, Session,
    SessionId, Thread,
};

use crate::ports::{CloneRoot, RememberedPane};

/// The creation timestamp every fake-created row carries. Fixed so assertions
/// can name it; the real store stamps the wall clock.
const FAKE_CREATED_AT: &str = "2026-01-01T00:00:00Z";

/// The timestamp a fake update re-stamps `updated_at` with. Distinct from
/// [`FAKE_CREATED_AT`] so a test can tell an edited row from an untouched one —
/// which the real store's second-resolution clock cannot guarantee within a
/// single test.
const FAKE_UPDATED_AT: &str = "2026-01-02T00:00:00Z";

/// The `held_at` stamp both hold producers write (the boot restore and the
/// echo-deadline park). Fixed for the same reason as [`FAKE_CREATED_AT`]: a
/// test asserts the marker's presence, never its value.
const HELD_AT: &str = "2026-01-01T00:00:00Z";

#[derive(Default)]
pub(crate) struct FakeStoreInner {
    pub(crate) sessions: Vec<Session>,
    pub(crate) threads: Vec<Thread>,
    pub(crate) next_thread_id: i64,
    pub(crate) sends: Vec<Send>,
    pub(crate) next_send_id: i64,
    pub(crate) messages: Vec<Message>,
    pub(crate) permissions: Vec<PermissionRequest>,
    pub(crate) next_perm_id: i64,
    pub(crate) transcript_lines_read: HashMap<SessionId, usize>,
    pub(crate) launch_options: Vec<LaunchOption>,
    pub(crate) next_launch_option_id: i64,
    pub(crate) prompt_templates: Vec<PromptTemplate>,
    pub(crate) next_prompt_template_id: i64,
    /// The kept layout of each board, mirroring the SQL `board_layout` table.
    pub(crate) board_layouts: HashMap<BoardId, BoardLayout>,
    /// The recorded board operations, oldest first, mirroring the SQL
    /// `board_change` table.
    pub(crate) board_changes: Vec<board_changes::FakeBoardChange>,
    pub(crate) next_board_change_seq: i64,
    /// Each session's cursor over each board's operations, mirroring the SQL
    /// `board_change_cursor` table.
    pub(crate) board_change_cursors: HashMap<(SessionId, BoardId), i64>,
    /// The discussions on boards, mirroring the SQL `board_discussion` and
    /// `board_comment` tables.
    pub(crate) discussions: Vec<discussions::FakeDiscussion>,
    pub(crate) next_comment_seq: i64,
    /// The boards Delta created, as `(workdir, path)` and so sorted by path
    /// within a working directory, mirroring the SQL `created_board` table.
    pub(crate) created_boards: BTreeSet<(String, String)>,
    /// The board ids seen, mirroring the SQL `board_seen` table without its
    /// times: the fake has no clock, so no id is ever unseen long enough to
    /// be forgotten.
    pub(crate) seen_boards: HashSet<BoardId>,
    /// Outstanding background-task launches keyed by `(session_id,
    /// tool_use_id)`, mirroring the SQL `subagent_launch` table. The value is
    /// the `SubagentLaunch` carrying the launching thread plus the optional
    /// `task_id` learned via the `PostToolUse(Agent)` hook.
    pub(crate) subagent_launches: HashMap<(SessionId, String), SubagentLaunch>,
    /// The launches among [`Self::subagent_launches`] that lit the running
    /// indicator, in the order they were marked, mirroring the SQL
    /// `subagent_launch.drives_indicator` / `subagent_type` / `description` columns.
    pub(crate) subagent_indicators: Vec<FakeSubagentIndicator>,
    pub(crate) clone_roots: Vec<CloneRoot>,
    /// The tmux pane each session row remembers, mirroring the SQL
    /// `session.tmux_session` / `tmux_pane` / `hooks_unreachable` columns.
    pub(crate) remembered_panes: HashMap<SessionId, RememberedPane>,
    /// How many times a session was opened (created or resumed): the fake's
    /// clock for `opened_at`, which stamps each opening one millisecond after
    /// the one before, so the open head's order never depends on a tie.
    pub(crate) openings: i64,
    /// When set, [`SendStore::cancel_send`](crate::ports::SendStore::cancel_send) fails with a store error, so a
    /// test can make the `TurnInput::Close` of a session with an unechoed send
    /// fail at its row write.
    pub(crate) fail_cancel_send: bool,
    /// When set, [`SubagentLaunchStore::clear_subagent_launch`](crate::ports::SubagentLaunchStore::clear_subagent_launch) fails with a store
    /// error for this tool_use id (and succeeds for every other), so a test
    /// can make the process-gone subagent sweep hit a failing row write.
    pub(crate) fail_clear_subagent_launch_for: Option<String>,
    /// When set, [`SessionRecordStore::session`](crate::ports::SessionRecordStore::session)
    /// fails with a store error for this session (and succeeds for every
    /// other), so a test can make one session's background tick fail outside
    /// its transcript read.
    pub(crate) fail_session_lookup_for: Option<SessionId>,
    /// When set, [`SessionRecordStore::record_session_opened`](crate::ports::SessionRecordStore::record_session_opened)
    /// fails with a store error, so a test can check that a failure to date an
    /// opening does not fail the open.
    pub(crate) fail_record_session_opened: bool,
    /// When set, [`MessageStore::set_transcript_lines_read`](crate::ports::MessageStore::set_transcript_lines_read)
    /// fails with a store error, so a test can make the line cursor stay put
    /// after a read.
    pub(crate) fail_set_transcript_lines_read: bool,
    /// How many times some read methods were called, for tests that assert a
    /// use case reads in batches rather than once per row.
    pub(crate) calls: FakeStoreCalls,
}

/// One launch marked as lighting the running indicator (see
/// [`FakeStoreInner::subagent_indicators`]).
#[derive(Debug, Clone)]
pub(crate) struct FakeSubagentIndicator {
    pub(crate) session_id: SessionId,
    pub(crate) tool_use_id: String,
    pub(crate) subagent_type: Option<String>,
    pub(crate) description: Option<String>,
}

/// Call counts of the fake's thread reads (see [`FakeStoreInner::calls`]).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct FakeStoreCalls {
    pub(crate) list_threads: usize,
    pub(crate) list_threads_by_session_ids: usize,
    pub(crate) main_thread_id: usize,
}

#[derive(Default)]
pub(crate) struct FakeStore {
    pub(crate) inner: Mutex<FakeStoreInner>,
}
