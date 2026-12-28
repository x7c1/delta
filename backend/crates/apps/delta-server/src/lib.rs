//! Delta server library.
//!
//! Hosts the control plane (Claude Code HTTP hooks), the browser REST surface
//! (`/api/*`), a browser event WebSocket (`/ws`), a PTY bridge that attaches an
//! xterm.js terminal to the tmux pane (`/pty`), the comms-log stream that gives
//! a terminal-less session the equivalent window (`/comms`), and the board API
//! (`/board/*`) an agent reads and changes the boards in its working directory
//! through. The binary in `main.rs` is a thin wrapper that binds a listener and serves [`router`];
//! everything testable lives here so integration tests can drive [`router`]
//! directly. The [`config`] and [`serve`] modules hold the startup both the
//! binary and the desktop shell (`delta-desktop`) run; [`open_url`] and
//! [`token_file`] are how a browser and a local client come to hold the
//! per-run bearer token.

mod api;
mod app;
mod auth_guard;
mod board_api;
mod board_auth_guard;
mod board_credentials;
mod board_plugin;
mod board_tokens;
mod claude_version;
mod comms;
mod comms_log;
pub mod config;
mod hook_auth_guard;
mod hooks;
mod one_time_codes;
pub mod open_url;
mod origin_guard;
mod panic_log;
mod pty;
mod request_log;
mod route_binder;
pub mod serve;
mod socket_limits;
mod state;
mod storage_inventory;
#[cfg(test)]
mod test_support;
pub mod token_file;
mod trace_warning;
mod version;
mod ws;

pub use app::router;
pub use board_credentials::BoardCredentials;
pub use board_tokens::BoardTokens;
pub use claude_version::log_claude_version;
pub use comms_log::{CommsLogHub, CommsSubscription, COMMS_RING_CAPACITY};
pub use one_time_codes::CODE_LIFETIME;
pub use state::AppState;
pub use storage_inventory::StorageInventory;
pub use trace_warning::warn_if_tracing_everything;
pub use version::display_version;
