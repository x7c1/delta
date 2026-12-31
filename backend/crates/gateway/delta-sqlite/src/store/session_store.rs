//! [`SqliteStore`]'s impls of the stores
//! [`SessionStore`](delta_usecase::SessionStore) gathers, one per store.
//!
//! Every method forwards to the inherent method of the same name (inherent
//! methods take precedence in method resolution), and those live in the
//! per-aggregate sibling modules; `SessionStore` itself comes with the blanket
//! impl over the gathered stores.

use std::collections::BTreeMap;

use async_trait::async_trait;

use delta_attribution::SubagentLaunch;
use delta_model::{
    AgentProvider, BoardId, BoardLayout, CommentTarget, CommentThreadId, LaunchOption, Message,
    MessageUuid, OpDescription, PermissionRequest, PromptTemplate, Send, Session, SessionId,
    SessionStatus, Thread, ThreadId,
};
use delta_usecase::{
    BoardChangeAuthor, BoardChangeStore, BoardChangesRead, BoardLayoutStore, CloneRoot,
    CloneRootStore, CommentThreadRead, CommentThreadStore, CommentThreadSummary, CreatedBoardStore,
    LaunchOptionStore, MessageStore, NewComment, NewSession, PermissionStore, PreparingSession,
    PromptTemplateStore, RecentWorkdir, RememberedPane, RememberedPaneStore, RepositoryCloneRow,
    RunningSubagentLaunch, SeenBoardStore, SendStore, SessionHistoryStore, SessionPageCursor,
    SessionPageRow, SessionRecordStore, SpawningSession, SubagentLaunchStore, ThreadStore,
};

use super::SqliteStore;

#[async_trait]
impl SessionRecordStore for SqliteStore {
    async fn register_session(
        &self,
        new: NewSession,
    ) -> std::result::Result<(Session, ThreadId), delta_usecase::Error> {
        self.register_session(new).await
    }

    async fn insert_spawning_session(
        &self,
        spawning: SpawningSession<'_>,
    ) -> std::result::Result<(Session, ThreadId), delta_usecase::Error> {
        self.insert_spawning_session(spawning).await
    }

    async fn insert_preparing_session(
        &self,
        preparing: PreparingSession<'_>,
    ) -> std::result::Result<(Session, ThreadId), delta_usecase::Error> {
        self.insert_preparing_session(preparing).await
    }

    async fn launch_prepared_session(
        &self,
        spawning: SpawningSession<'_>,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.launch_prepared_session(spawning).await
    }

    async fn fail_interrupted_preparations(
        &self,
        reason: &str,
    ) -> std::result::Result<Vec<SessionId>, delta_usecase::Error> {
        self.fail_interrupted_preparations(reason).await
    }

    async fn set_provider_ids(
        &self,
        id: &SessionId,
        provider_session_id: Option<&str>,
        provider_thread_id: Option<&str>,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.set_provider_ids(id, provider_session_id, provider_thread_id)
            .await
    }

    async fn delete_session(
        &self,
        id: &SessionId,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.delete_session(id).await
    }

    async fn mark_session_failed(
        &self,
        id: &SessionId,
        reason: Option<&str>,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.mark_session_failed(id, reason).await
    }

    async fn record_closed_reason(
        &self,
        id: &SessionId,
        reason: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.record_closed_reason(id, reason).await
    }

    async fn record_session_opened(
        &self,
        id: &SessionId,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.record_session_opened(id).await
    }

    async fn relocate_transcript(
        &self,
        id: &SessionId,
        transcript_path: &str,
        cwd: Option<&str>,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.relocate_transcript(id, transcript_path, cwd).await
    }

    async fn list_sessions_page(
        &self,
        cursor: Option<SessionPageCursor>,
        limit: u32,
    ) -> std::result::Result<Vec<SessionPageRow>, delta_usecase::Error> {
        self.list_sessions_page(cursor, limit).await
    }

    async fn list_sessions_by_ids(
        &self,
        ids: &[SessionId],
    ) -> std::result::Result<Vec<SessionPageRow>, delta_usecase::Error> {
        self.list_sessions_by_ids(ids).await
    }

    async fn session(
        &self,
        id: &SessionId,
    ) -> std::result::Result<Option<Session>, delta_usecase::Error> {
        self.session(id).await
    }

    async fn list_prunable_sessions(
        &self,
        cutoff: &str,
        statuses: &[SessionStatus],
    ) -> std::result::Result<Vec<SessionId>, delta_usecase::Error> {
        self.list_prunable_sessions(cutoff, statuses).await
    }
}

#[async_trait]
impl RememberedPaneStore for SqliteStore {
    async fn remember_pane(
        &self,
        id: &SessionId,
        pane: &RememberedPane,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.remember_pane(id, pane).await
    }

    async fn forget_pane(&self, id: &SessionId) -> std::result::Result<(), delta_usecase::Error> {
        self.forget_pane(id).await
    }

    async fn remembered_pane(
        &self,
        id: &SessionId,
    ) -> std::result::Result<Option<RememberedPane>, delta_usecase::Error> {
        self.remembered_pane(id).await
    }

    async fn remembered_panes(
        &self,
    ) -> std::result::Result<Vec<(SessionId, RememberedPane)>, delta_usecase::Error> {
        self.remembered_panes().await
    }
}

#[async_trait]
impl SessionHistoryStore for SqliteStore {
    async fn recent_workdirs(
        &self,
        limit: u32,
    ) -> std::result::Result<Vec<RecentWorkdir>, delta_usecase::Error> {
        self.recent_workdirs(limit).await
    }

    async fn cwd_exists(&self, path: &str) -> std::result::Result<bool, delta_usecase::Error> {
        self.cwd_exists(path).await
    }

    async fn dir_used_by_session(
        &self,
        path: &str,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.dir_used_by_session(path).await
    }

    async fn repository_awaited_by_session(
        &self,
        owner: &str,
        repo: &str,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.repository_awaited_by_session(owner, repo).await
    }

    async fn repository_clone_rows(
        &self,
        worktree_base: &str,
        active_repo_limit: i64,
        user_clone_limit: i64,
        generated_clone_limit: i64,
    ) -> std::result::Result<Vec<RepositoryCloneRow>, delta_usecase::Error> {
        self.repository_clone_rows(
            worktree_base,
            active_repo_limit,
            user_clone_limit,
            generated_clone_limit,
        )
        .await
    }
}

#[async_trait]
impl CloneRootStore for SqliteStore {
    async fn list_clone_roots(&self) -> std::result::Result<Vec<CloneRoot>, delta_usecase::Error> {
        self.list_clone_roots().await
    }

    async fn insert_clone_root(
        &self,
        path: &str,
    ) -> std::result::Result<CloneRoot, delta_usecase::Error> {
        self.insert_clone_root(path).await
    }

    async fn delete_clone_root(&self, path: &str) -> std::result::Result<(), delta_usecase::Error> {
        self.delete_clone_root(path).await
    }
}

#[async_trait]
impl ThreadStore for SqliteStore {
    async fn main_thread_id(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<ThreadId, delta_usecase::Error> {
        self.main_thread_id(session_id).await
    }

    async fn thread(
        &self,
        id: ThreadId,
    ) -> std::result::Result<Option<Thread>, delta_usecase::Error> {
        self.thread(id).await
    }

    async fn list_threads(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Vec<Thread>, delta_usecase::Error> {
        self.list_threads(session_id).await
    }

    async fn list_threads_by_session_ids(
        &self,
        session_ids: &[SessionId],
    ) -> std::result::Result<Vec<Thread>, delta_usecase::Error> {
        self.list_threads_by_session_ids(session_ids).await
    }

    async fn create_thread(
        &self,
        session_id: &SessionId,
        title: &str,
        parent_thread_id: Option<ThreadId>,
    ) -> std::result::Result<Thread, delta_usecase::Error> {
        self.create_thread(session_id, title, parent_thread_id)
            .await
    }

    async fn latest_user_thread(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Option<ThreadId>, delta_usecase::Error> {
        self.latest_user_thread(session_id).await
    }
}

#[async_trait]
impl SendStore for SqliteStore {
    async fn enqueue_send(
        &self,
        session_id: &SessionId,
        thread_id: ThreadId,
        semantic_parent_uuid: Option<&MessageUuid>,
        text: &str,
        locator_quote: Option<&str>,
    ) -> std::result::Result<Send, delta_usecase::Error> {
        self.enqueue_send(
            session_id,
            thread_id,
            semantic_parent_uuid,
            text,
            locator_quote,
        )
        .await
    }

    async fn enqueue_queued_send(
        &self,
        session_id: &SessionId,
        thread_id: ThreadId,
        semantic_parent_uuid: Option<&MessageUuid>,
        text: &str,
        locator_quote: Option<&str>,
    ) -> std::result::Result<Send, delta_usecase::Error> {
        self.enqueue_queued_send(
            session_id,
            thread_id,
            semantic_parent_uuid,
            text,
            locator_quote,
        )
        .await
    }

    async fn send(&self, id: i64) -> std::result::Result<Option<Send>, delta_usecase::Error> {
        self.send(id).await
    }

    async fn next_queued_send(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Option<Send>, delta_usecase::Error> {
        self.next_queued_send(session_id).await
    }

    async fn open_sends(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Vec<Send>, delta_usecase::Error> {
        self.open_sends(session_id).await
    }

    async fn promote_queued_send(&self, id: i64) -> std::result::Result<(), delta_usecase::Error> {
        self.promote_queued_send(id).await
    }

    async fn requeue_send(&self, id: i64) -> std::result::Result<(), delta_usecase::Error> {
        self.requeue_send(id).await
    }

    async fn restore_all_dispatched(&self) -> std::result::Result<usize, delta_usecase::Error> {
        self.restore_all_dispatched().await
    }

    async fn hold_send_for_release(
        &self,
        id: i64,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.hold_send_for_release(id).await
    }

    async fn release_held_send(&self, id: i64) -> std::result::Result<bool, delta_usecase::Error> {
        self.release_held_send(id).await
    }

    async fn settle_held_send(
        &self,
        id: i64,
        matched_uuid: &MessageUuid,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.settle_held_send(id, matched_uuid).await
    }

    async fn head_dispatched_send(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Option<Send>, delta_usecase::Error> {
        self.head_dispatched_send(session_id).await
    }

    async fn dispatched_sends(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Vec<Send>, delta_usecase::Error> {
        self.dispatched_sends(session_id).await
    }

    async fn mark_send_matched(
        &self,
        id: i64,
        matched_uuid: &MessageUuid,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.mark_send_matched(id, matched_uuid).await
    }

    async fn settle_send_delivered(
        &self,
        id: i64,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.settle_send_delivered(id).await
    }

    async fn cancel_send(&self, id: i64) -> std::result::Result<(), delta_usecase::Error> {
        self.cancel_send(id).await
    }

    async fn cancel_queued_send(&self, id: i64) -> std::result::Result<bool, delta_usecase::Error> {
        self.cancel_queued_send(id).await
    }
}

#[async_trait]
impl MessageStore for SqliteStore {
    async fn upsert_messages(
        &self,
        messages: &[Message],
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.upsert_messages(messages).await
    }

    async fn message_count(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<usize, delta_usecase::Error> {
        self.message_count(session_id).await
    }

    async fn latest_message_uuid(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Option<MessageUuid>, delta_usecase::Error> {
        self.latest_message_uuid(session_id).await
    }

    async fn transcript_lines_read(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<usize, delta_usecase::Error> {
        self.transcript_lines_read(session_id).await
    }

    async fn set_transcript_lines_read(
        &self,
        session_id: &SessionId,
        lines: usize,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.set_transcript_lines_read(session_id, lines).await
    }

    async fn thread_messages(
        &self,
        thread_id: ThreadId,
    ) -> std::result::Result<Vec<Message>, delta_usecase::Error> {
        self.thread_messages(thread_id).await
    }

    async fn last_activity_at(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Option<String>, delta_usecase::Error> {
        self.last_activity_at(session_id).await
    }
}

#[async_trait]
impl PermissionStore for SqliteStore {
    async fn record_permission_request(
        &self,
        session_id: &SessionId,
        tool_name: &str,
        tool_input_json: &str,
        tool_use_id: Option<&str>,
    ) -> std::result::Result<PermissionRequest, delta_usecase::Error> {
        self.record_permission_request(session_id, tool_name, tool_input_json, tool_use_id)
            .await
    }

    async fn decide_permission_request(
        &self,
        request_id: i64,
        allowed: bool,
    ) -> std::result::Result<Option<PermissionRequest>, delta_usecase::Error> {
        self.decide_permission_request(request_id, allowed).await
    }

    async fn resolve_permission_by_tool_use_id(
        &self,
        session_id: &SessionId,
        tool_use_id: &str,
        allowed: bool,
    ) -> std::result::Result<Vec<i64>, delta_usecase::Error> {
        self.resolve_permission_by_tool_use_id(session_id, tool_use_id, allowed)
            .await
    }

    async fn deny_pending_permission_requests(
        &self,
        session_id: &SessionId,
        reason: &str,
    ) -> std::result::Result<Vec<i64>, delta_usecase::Error> {
        self.deny_pending_permission_requests(session_id, reason)
            .await
    }
}

#[async_trait]
impl SubagentLaunchStore for SqliteStore {
    async fn record_subagent_launch(
        &self,
        session_id: &SessionId,
        tool_use_id: &str,
        thread_id: ThreadId,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.record_subagent_launch(session_id, tool_use_id, thread_id)
            .await
    }

    async fn upgrade_subagent_task_id(
        &self,
        session_id: &SessionId,
        tool_use_id: &str,
        task_id: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.upgrade_subagent_task_id(session_id, tool_use_id, task_id)
            .await
    }

    async fn clear_subagent_launch(
        &self,
        session_id: &SessionId,
        tool_use_id: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.clear_subagent_launch(session_id, tool_use_id).await
    }

    async fn outstanding_subagent_launches(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<BTreeMap<String, SubagentLaunch>, delta_usecase::Error> {
        self.outstanding_subagent_launches(session_id).await
    }

    async fn record_subagent_indicator(
        &self,
        session_id: &SessionId,
        tool_use_id: &str,
        subagent_type: Option<&str>,
        description: Option<&str>,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.record_subagent_indicator(session_id, tool_use_id, subagent_type, description)
            .await
    }

    async fn running_subagent_launches(
        &self,
        session_id: &SessionId,
    ) -> std::result::Result<Vec<RunningSubagentLaunch>, delta_usecase::Error> {
        self.running_subagent_launches(session_id).await
    }
}

#[async_trait]
impl LaunchOptionStore for SqliteStore {
    async fn list_launch_options(
        &self,
    ) -> std::result::Result<Vec<LaunchOption>, delta_usecase::Error> {
        self.list_launch_options().await
    }

    async fn launch_option(
        &self,
        id: i64,
    ) -> std::result::Result<Option<LaunchOption>, delta_usecase::Error> {
        self.launch_option(id).await
    }

    async fn create_launch_option(
        &self,
        label: Option<&str>,
        name: &str,
        value: Option<&str>,
        default_enabled: bool,
        provider: AgentProvider,
    ) -> std::result::Result<LaunchOption, delta_usecase::Error> {
        self.create_launch_option(label, name, value, default_enabled, provider)
            .await
    }

    async fn set_launch_option_default_enabled(
        &self,
        id: i64,
        default_enabled: bool,
    ) -> std::result::Result<Option<LaunchOption>, delta_usecase::Error> {
        self.set_launch_option_default_enabled(id, default_enabled)
            .await
    }

    async fn delete_launch_option(&self, id: i64) -> std::result::Result<(), delta_usecase::Error> {
        self.delete_launch_option(id).await
    }

    async fn upsert_builtin_launch_option(
        &self,
        builtin_key: &str,
        label: &str,
        name: &str,
        value: Option<&str>,
        provider: AgentProvider,
    ) -> std::result::Result<LaunchOption, delta_usecase::Error> {
        self.upsert_builtin_launch_option(builtin_key, label, name, value, provider)
            .await
    }

    async fn delete_builtin_launch_options_except(
        &self,
        keys: &[&str],
    ) -> std::result::Result<usize, delta_usecase::Error> {
        self.delete_builtin_launch_options_except(keys).await
    }
}

#[async_trait]
impl PromptTemplateStore for SqliteStore {
    async fn list_prompt_templates(
        &self,
    ) -> std::result::Result<Vec<PromptTemplate>, delta_usecase::Error> {
        self.list_prompt_templates().await
    }

    async fn create_prompt_template(
        &self,
        label: &str,
        text: &str,
    ) -> std::result::Result<PromptTemplate, delta_usecase::Error> {
        self.create_prompt_template(label, text).await
    }

    async fn update_prompt_template(
        &self,
        id: i64,
        label: &str,
        text: &str,
    ) -> std::result::Result<Option<PromptTemplate>, delta_usecase::Error> {
        self.update_prompt_template(id, label, text).await
    }

    async fn delete_prompt_template(
        &self,
        id: i64,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.delete_prompt_template(id).await
    }
}

#[async_trait]
impl BoardLayoutStore for SqliteStore {
    async fn board_layout(
        &self,
        board_id: &BoardId,
    ) -> std::result::Result<Option<BoardLayout>, delta_usecase::Error> {
        self.board_layout(board_id).await
    }

    async fn put_board_layout(
        &self,
        board_id: &BoardId,
        engine: &str,
        layout: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.put_board_layout(board_id, engine, layout).await
    }
}

#[async_trait]
impl BoardChangeStore for SqliteStore {
    async fn record_board_changes(
        &self,
        board_id: &BoardId,
        session_id: &SessionId,
        author: BoardChangeAuthor,
        ops: &[OpDescription],
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.record_board_changes(board_id, session_id, author, ops)
            .await
    }

    async fn read_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
        include_agent: bool,
    ) -> std::result::Result<BoardChangesRead, delta_usecase::Error> {
        self.read_board_changes(session_id, board_id, include_agent)
            .await
    }

    async fn unread_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
    ) -> std::result::Result<u64, delta_usecase::Error> {
        self.unread_board_changes(session_id, board_id).await
    }
}

#[async_trait]
impl CommentThreadStore for SqliteStore {
    async fn start_comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.start_comment_thread(board_id, thread_id, target, first)
            .await
    }

    async fn add_comment(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        comment: NewComment<'_>,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.add_comment(board_id, thread_id, comment).await
    }

    async fn comment_threads(
        &self,
        board_id: &BoardId,
    ) -> std::result::Result<Vec<CommentThreadSummary>, delta_usecase::Error> {
        self.comment_threads(board_id).await
    }

    async fn comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
    ) -> std::result::Result<Option<CommentThreadRead>, delta_usecase::Error> {
        self.comment_thread(board_id, thread_id).await
    }

    async fn mark_comment_thread_read(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.mark_comment_thread_read(board_id, thread_id).await
    }

    async fn set_comment_thread_resolved(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        resolved: bool,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        self.set_comment_thread_resolved(board_id, thread_id, resolved)
            .await
    }
}

#[async_trait]
impl CreatedBoardStore for SqliteStore {
    async fn record_created_board(
        &self,
        workdir: &str,
        path: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.record_created_board(workdir, path).await
    }

    async fn created_boards(
        &self,
        workdir: &str,
    ) -> std::result::Result<Vec<String>, delta_usecase::Error> {
        self.created_boards(workdir).await
    }

    async fn forget_created_board(
        &self,
        workdir: &str,
        path: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.forget_created_board(workdir, path).await
    }
}

#[async_trait]
impl SeenBoardStore for SqliteStore {
    async fn mark_boards_seen(
        &self,
        board_ids: &[BoardId],
    ) -> std::result::Result<(), delta_usecase::Error> {
        self.mark_boards_seen(board_ids).await
    }

    async fn forget_unseen_boards(
        &self,
        unseen_days: i64,
    ) -> std::result::Result<u64, delta_usecase::Error> {
        self.forget_unseen_boards(unseen_days).await
    }
}
