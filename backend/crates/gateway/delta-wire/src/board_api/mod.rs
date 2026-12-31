//! Request and response shapes of the board API (`/board/*`).
//!
//! The board API is how an agent reads and changes the boards — diagrams of
//! boxes and arrows saved as `.board.json` files — in its session's working
//! directory. It is a surface of its own, beside the browser's `/api/*`: it
//! takes a per-session board token instead of the per-run bearer token, so
//! its shapes live apart from [`crate::rest`]. The browser's board endpoints
//! (`/api/sessions/{id}/boards`, `/api/sessions/{id}/board` and
//! `/api/sessions/{id}/board/ops`) take and answer the same shapes, so they
//! reuse these.
//!
//! Each module owns the wire form of one shape. The board itself and what an
//! operation did are converted `From` the domain values of
//! [`delta_model::Board`]; an operation flows inward and converts into a
//! domain [`delta_model::BoardOp`]. All of these are exported to TypeScript by
//! the `export-ts` binary.
//!
//! Every shape both serializes and deserializes: the server reads requests
//! and writes responses, and the agent's command (`board-client`) does the
//! reverse with the same types, so the two cannot drift.
//!
//! The comment threads on a board's nodes, edges, lanes and groups are read and
//! written through the same surface (`/board/board/threads…`), and by the browser
//! under `/api/sessions/{id}/board/threads…` with the same shapes, besides
//! its listing, which also says what the person has not read, and the answer
//! to a person's comment, which also says whether the agent was told of it.
//!
//! The wire spells an operation and its result in kebab case (`add-node`,
//! `node-added`), the way the agent's command line names them.

mod agent_notice;
pub use agent_notice::WireAgentNotice;
mod board;
pub use board::WireBoard;
mod board_applied;
pub use board_applied::WireBoardApplied;
mod board_change;
pub use board_change::WireBoardChange;
mod board_change_op;
pub use board_change_op::WireBoardChangeOp;
mod board_changes_response;
pub use board_changes_response::WireBoardChangesResponse;
mod board_edge;
pub use board_edge::WireBoardEdge;
mod board_entry;
pub use board_entry::WireBoardEntry;
mod board_error_body;
pub use board_error_body::WireBoardErrorBody;
mod board_group;
pub use board_group::WireBoardGroup;
mod board_lane;
pub use board_lane::WireBoardLane;
mod board_list_response;
pub use board_list_response::WireBoardListResponse;
mod board_node;
pub use board_node::WireBoardNode;
mod board_op;
pub use board_op::WireBoardOp;
mod board_ops_request;
pub use board_ops_request::WireBoardOpsRequest;
mod board_ops_response;
pub use board_ops_response::WireBoardOpsResponse;
mod board_response;
pub use board_response::WireBoardResponse;
/// How many changes a session's first read of a board's changes shows at
/// most. The unread count in [`WireBoardResponse`] counts one past it, so a
/// count above it means "more than this".
pub use delta_usecase::FIRST_READ_BOARD_CHANGES;
mod comment;
pub use comment::WireComment;
mod comment_author;
pub use comment_author::WireCommentAuthor;
mod comment_request;
pub use comment_request::WireCommentRequest;
mod comment_target;
pub use comment_target::WireCommentTarget;
mod comment_target_kind;
pub use comment_target_kind::WireCommentTargetKind;
mod comment_target_ref;
pub use comment_target_ref::WireCommentTargetRef;
mod comment_thread;
pub use comment_thread::WireCommentThread;
mod comment_thread_entry;
pub use comment_thread_entry::WireCommentThreadEntry;
mod comment_threads_response;
pub use comment_threads_response::WireCommentThreadsResponse;
mod create_board_request;
pub use create_board_request::WireCreateBoardRequest;
mod edge_mention;
pub use edge_mention::WireEdgeMention;
mod group_change;
pub use group_change::WireGroupChange;
mod group_mention;
pub use group_mention::WireGroupMention;
mod lane_change;
pub use lane_change::WireLaneChange;
mod lane_mention;
pub use lane_mention::WireLaneMention;
mod lane_move;
pub use lane_move::WireLaneMove;
mod node_mention;
pub use node_mention::WireNodeMention;
mod note_change;
pub use note_change::WireNoteChange;
mod session_comment_request;
pub use session_comment_request::WireSessionCommentRequest;
mod session_comment_thread;
pub use session_comment_thread::WireSessionCommentThread;
mod session_comment_thread_entry;
pub use session_comment_thread_entry::WireSessionCommentThreadEntry;
mod session_comment_threads_response;
pub use session_comment_threads_response::WireSessionCommentThreadsResponse;
mod session_start_comment_thread_request;
pub use session_start_comment_thread_request::WireSessionStartCommentThreadRequest;
mod start_comment_thread_request;
pub use start_comment_thread_request::WireStartCommentThreadRequest;
