//! Router assembly: the composition root that binds a handler to every
//! endpoint `delta-wire` declares.
//!
//! What each endpoint is for — and which wire shapes it speaks — is documented
//! at the declaration in [`delta_wire::endpoint`], so this file stays a list of
//! bindings, with `RouteBinder` rejecting any drift between the two.
//!
//! Under the `embed-web` feature the built web frontend is mounted behind those
//! bindings, as the router's fallback — see the `static_web` module (named
//! rather than linked: it is not compiled without the feature, so a link would
//! not resolve there). The request log ([`crate::request_log`]) wraps the
//! whole of it.

use axum::Router;

use delta_wire::endpoint;

use crate::api;
use crate::board_api;
use crate::comms;
use crate::hooks;
use crate::pty;
use crate::route_binder::RouteBinder;
use crate::state::AppState;
use crate::ws;

/// Build the application router with all routes wired to shared state, plus the
/// built web frontend when the `embed-web` feature is on, every request logged
/// by `crate::request_log`.
///
/// # Panics
///
/// If the bound routes are not exactly the declared ones — see `RouteBinder` —
/// or, with `embed-web`, if the embedded build is broken — see
/// `static_web::mount`.
pub fn router(state: AppState) -> Router {
    #[cfg(feature = "embed-web")]
    let app = static_web::mount(api_router(state), &static_web::BUILT);
    #[cfg(not(feature = "embed-web"))]
    let app = api_router(state);
    with_request_log(app)
}

/// `app` with every request logged. Applied with `Router::layer`, outside the
/// guards the routes already carry, so a refused request is logged too and the
/// matched route is known (see [`crate::request_log`]).
fn with_request_log(app: Router) -> Router {
    app.layer(axum::middleware::from_fn(crate::request_log::log_request))
}

/// The declared endpoints alone, behind their guards — [`router`] without the
/// static frontend.
fn api_router(state: AppState) -> Router {
    RouteBinder::new()
        .bind(endpoint::Health, health)
        // Control plane: Claude Code HTTP hooks.
        .bind(endpoint::HookUserPromptSubmit, hooks::user_prompt_submit)
        .bind(endpoint::HookStop, hooks::stop)
        .bind(endpoint::HookMessageDisplay, hooks::message_display)
        .bind(endpoint::HookPreToolUse, hooks::pre_tool_use)
        .bind(endpoint::HookPostToolUse, hooks::post_tool_use)
        .bind(endpoint::HookPermissionRequest, hooks::permission_request)
        .bind(endpoint::HookSessionStart, hooks::session_start)
        .bind(endpoint::HookSessionEnd, hooks::session_end)
        .bind(endpoint::HookStatusLine, hooks::status_line)
        // Browser REST surface: queries and commands.
        .bind(endpoint::ExchangeAuthCode, api::exchange_auth_code)
        .bind(endpoint::MintAuthCode, api::mint_auth_code)
        .bind(endpoint::ListSessions, api::list_sessions)
        .bind(endpoint::OpenSession, api::open_session)
        .bind(endpoint::CloseSession, api::close_session)
        .bind(endpoint::ConfirmAgentSettings, api::confirm_agent_settings)
        .bind(endpoint::RefuseAgentSettings, api::refuse_agent_settings)
        .bind(endpoint::DeleteSession, api::delete_session)
        .bind(endpoint::PreviewPruneSessions, api::preview_prune_sessions)
        .bind(endpoint::PruneSessions, api::prune_sessions)
        .bind(endpoint::InterruptSession, api::interrupt)
        .bind(endpoint::StopTurn, api::stop_turn)
        .bind(endpoint::ListThreads, api::list_threads)
        .bind(endpoint::ListSends, api::list_sends)
        .bind(endpoint::ListSessionBoards, board_api::list_session_boards)
        .bind(endpoint::GetSessionBoard, board_api::get_session_board)
        .bind(
            endpoint::ApplySessionBoardOps,
            board_api::apply_session_board_ops,
        )
        .bind(
            endpoint::DeleteSessionBoard,
            board_api::delete_session_board,
        )
        .bind(
            endpoint::ListSessionCommentThreads,
            board_api::list_session_comment_threads,
        )
        .bind(
            endpoint::StartSessionCommentThread,
            board_api::start_session_comment_thread,
        )
        .bind(
            endpoint::GetSessionCommentThread,
            board_api::get_session_comment_thread,
        )
        .bind(
            endpoint::ReplyToSessionCommentThread,
            board_api::reply_to_session_comment_thread,
        )
        .bind(
            endpoint::MarkSessionCommentThreadRead,
            board_api::mark_session_comment_thread_read,
        )
        .bind(
            endpoint::ResolveSessionCommentThread,
            board_api::resolve_session_comment_thread,
        )
        .bind(
            endpoint::ReopenSessionCommentThread,
            board_api::reopen_session_comment_thread,
        )
        .bind(endpoint::GetBoardLayout, api::get_board_layout)
        .bind(endpoint::SaveBoardLayout, api::save_board_layout)
        .bind(endpoint::ListThreadMessages, api::thread_messages)
        .bind(endpoint::CreateSend, api::create_send)
        .bind(endpoint::CheckLaunchTrust, api::check_launch_trust)
        .bind(endpoint::CancelSend, api::cancel_send)
        .bind(endpoint::ReleaseSend, api::release_send)
        .bind(endpoint::DecidePermission, api::decide_permission)
        .bind(endpoint::AnswerQuestion, api::answer_question)
        .bind(endpoint::CancelQuestion, api::cancel_question)
        .bind(endpoint::ListWorkdir, api::list_workdir)
        .bind(endpoint::RecentWorkdir, api::recent_workdir)
        .bind(endpoint::WorkdirGit, api::workdir_git)
        .bind(endpoint::WorkdirGitBranches, api::workdir_git_branches)
        .bind(endpoint::OpenCwd, api::open_cwd)
        .bind(endpoint::OpenablePath, api::openable_path)
        .bind(endpoint::OpenPath, api::open_path)
        .bind(endpoint::ListRepositories, api::list_repositories)
        .bind(endpoint::CloneRepository, api::clone_repository)
        .bind(endpoint::ListCloneRoots, api::list_clone_roots)
        .bind(endpoint::CreateCloneRoot, api::create_clone_root)
        .bind(endpoint::DeleteCloneRoot, api::delete_clone_root)
        .bind(endpoint::ListPullRequests, api::list_pull_requests)
        .bind(
            endpoint::ListGithubRepositories,
            api::list_github_repositories,
        )
        .bind(
            endpoint::SearchGithubRepositories,
            api::search_github_repositories,
        )
        .bind(
            endpoint::LookupGithubRepository,
            api::lookup_github_repository,
        )
        .bind(endpoint::ListProviders, api::list_providers)
        .bind(endpoint::ListLaunchOptions, api::list_launch_options)
        .bind(endpoint::CreateLaunchOption, api::create_launch_option)
        .bind(endpoint::UpdateLaunchOption, api::update_launch_option)
        .bind(endpoint::DeleteLaunchOption, api::delete_launch_option)
        .bind(endpoint::ListPromptTemplates, api::list_prompt_templates)
        .bind(endpoint::CreatePromptTemplate, api::create_prompt_template)
        .bind(endpoint::UpdatePromptTemplate, api::update_prompt_template)
        .bind(endpoint::DeletePromptTemplate, api::delete_prompt_template)
        .bind(endpoint::GetVersion, api::get_version)
        .bind(endpoint::GetLatestRelease, api::get_latest_release)
        .bind(
            endpoint::DownloadLatestRelease,
            api::download_latest_release,
        )
        .bind(endpoint::InstallLatestRelease, api::install_latest_release)
        .bind(endpoint::RestartLatestRelease, api::restart_latest_release)
        .bind(endpoint::GetStorage, api::get_storage)
        .bind(endpoint::ListOrphanWorktrees, api::list_orphan_worktrees)
        .bind(endpoint::ListDeltaClones, api::list_delta_clones)
        .bind(endpoint::RemoveOrphanWorktree, api::remove_orphan_worktree)
        .bind(endpoint::DeleteSnapshot, api::delete_snapshot)
        .bind(endpoint::EraseEverything, api::erase_everything)
        .bind(endpoint::ReportFailure, api::report_failure)
        // Board API: an agent's boards, behind the board-token guard.
        .bind(endpoint::ListBoards, board_api::list_boards)
        .bind(endpoint::CreateBoard, board_api::create_board)
        .bind(endpoint::GetBoard, board_api::get_board)
        .bind(endpoint::GetBoardChanges, board_api::get_board_changes)
        .bind(endpoint::ApplyBoardOps, board_api::apply_board_ops)
        .bind(endpoint::DeleteBoard, board_api::delete_board)
        .bind(
            endpoint::ListCommentThreads,
            board_api::list_comment_threads,
        )
        .bind(
            endpoint::StartCommentThread,
            board_api::start_comment_thread,
        )
        .bind(endpoint::GetCommentThread, board_api::get_comment_thread)
        .bind(
            endpoint::ReplyToCommentThread,
            board_api::reply_to_comment_thread,
        )
        // Streams.
        .bind(endpoint::SessionEventStream, ws::ws_handler)
        .bind(endpoint::PtyStream, pty::pty_handler)
        .bind(endpoint::CommsStream, comms::comms_handler)
        .finish(state)
}

async fn health() -> &'static str {
    "ok"
}

#[cfg(any(test, feature = "embed-web"))]
mod static_web;

#[cfg(test)]
mod tests;
