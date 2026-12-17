//! Shared `#[cfg(test)]` fakes and builders for the interactor use-case tests.
//!
//! Split so no single file becomes a dumping ground: the four port fakes each
//! get their own file, with the transcript-line builders, hook builders, send
//! targets, and the interactor factory grouped by purpose.

mod call_journal;
mod factory;
mod fake_agent;
mod fake_binary_detector;
mod fake_board_credential_issuer;
mod fake_external_opener;
mod fake_gh_cli;
mod fake_git_worktree;
mod fake_launch_option_vocabulary;
mod fake_store;
mod fake_tmux;
mod fake_transcript;
mod fake_workspace;
mod hooks;
mod log_capture;
mod spawning;
mod targets;
mod transcript_lines;

pub(crate) use call_journal::CallJournal;
pub(crate) use factory::{
    interactor, interactor_with_codex_factory, interactor_with_codex_factory_and_event_sink,
    interactor_with_event_sink, interactor_with_failing_create_session_and_event_sink,
    interactor_with_failing_tmux, interactor_with_gh_and_event_sink, interactor_with_git,
    interactor_with_git_and_codex_factory, interactor_with_git_and_codex_factory_and_event_sink,
    interactor_with_git_and_event_sink, interactor_with_git_and_gh,
    interactor_with_git_and_worktree_base, interactor_with_tmux,
    interactor_with_tmux_workspace_and_git, interactor_with_transcript_root,
    interactor_with_workspace_and_git, TestInteractor, SEED_TRANSCRIPT_PATH, TEST_SETTINGS_JSON,
    TEST_SETTINGS_PATH, TEST_WORKDIR, TEST_WORKTREE_BASE, TICK_BOUND,
};
pub(crate) use fake_agent::{ConnectGate, FakeAgentFactory, FAKE_AGENT_CAPABILITIES};
pub(crate) use fake_binary_detector::FakeBinaryDetector;
pub(crate) use fake_board_credential_issuer::{
    FakeBoardCredentialIssuer, IssuedCredential, FAKE_BOARD_PLUGIN_DIR,
};
pub(crate) use fake_external_opener::FakeExternalOpener;
pub(crate) use fake_gh_cli::{FakeGhCli, CLONE_MARKER};
pub(crate) use fake_git_worktree::{FakeGitWorktree, Scripted, WorktreeGate, FAKE_HEAD_COMMIT};
pub(crate) use fake_launch_option_vocabulary::{FakeLaunchOptionVocabulary, DANGEROUS_NAME};
pub(crate) use fake_store::FakeStore;
pub(crate) use fake_tmux::{FakeTmux, PaneInput, TmuxGate};
pub(crate) use fake_transcript::FakeTranscript;
pub(crate) use fake_workspace::FakeWorkspace;
pub(crate) use hooks::{session_start, session_start_at, submit, submit_for, submit_in};
pub(crate) use log_capture::{capture_logs, capture_warnings};
pub(crate) use spawning::spawning_session;
pub(crate) use targets::{branch_off, to};
pub(crate) use transcript_lines::{
    agent_tool_use_line, api_error_line, assistant_line, assistant_line_at,
    background_tool_use_line, bash_tool_use_line, compact_summary_line, errored_tool_result_line,
    foreground_agent_tool_use_line, forked_skill_launch_line, interrupt_line,
    local_command_caveat_line, local_command_name_line, local_command_stdout_line,
    queued_command_line, queued_replay_line, task_notification_line,
    task_notification_line_both_missing, task_notification_line_task_id_only,
    task_output_result_line, task_output_tool_use_line, tool_result_line,
    unknown_command_notice_line, user_line, with_prompt_id,
};

// Re-exported so test files can call the session-store methods on
// `ix.store()` (e.g. `main_thread_id`, `create_thread`) via the `testing::*`
// glob without each importing the stores directly, and build the argument to
// `insert_spawning_session` from the [`spawning_session`] default.
pub(crate) use crate::ports::{
    CloneRootStore, LaunchOptionStore, MessageStore, RememberedPaneStore, SendStore,
    SessionRecordStore, SpawningSession, SubagentLaunchStore, ThreadStore,
};
