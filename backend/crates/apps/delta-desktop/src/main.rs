//! Delta desktop shell.
//!
//! A launcher, not a second frontend: it starts `delta-server` inside its own
//! process on a loopback port and opens one webview window on
//! `http://127.0.0.1:<port>/`, where the server hands out the built SPA
//! (`embed-web`). The page served there carries no credential: the shell
//! mints a one-time code in process and opens the window at
//! `http://127.0.0.1:<port>/#code=<code>`, and the page trades the code for the
//! server's bearer token. Each launch mints a fresh code. Everything the page
//! does — REST, `/ws`, `/pty`, `/comms`, and the Claude Code hook callbacks to
//! `/hooks/*` — goes over plain HTTP to that loopback server, exactly as in
//! the browser. The page is not served over `tauri://` and uses no Tauri IPC.
//!
//! Startup, in order:
//!
//! 1. open the window at once, on a static placeholder page the shell serves
//!    itself ([`placeholder`]), so a launch shows a window within a moment
//!    however long the steps below take. Everything after this runs on a
//!    background thread, while the main thread runs the event loop;
//! 2. read the login shell's `PATH` and locale ([`login_env`]), so `tmux`,
//!    `claude` and `codex` are found and run in a UTF-8 locale when launched
//!    from Finder or a desktop file. They become the configuration's
//!    `child_env`, which the server sets on every command it starts, and the
//!    link opener gets them too;
//! 3. build the server configuration the CLI builds, under the app's bundle
//!    identifier: the server derives its data directory
//!    (`<platform data dir>/<identifier>`, the directory Tauri names the app
//!    data directory) and its tmux socket from it and creates the directory,
//!    so the dev build (`io.github.x7c1.delta.dev`) keeps apart from the
//!    installed app with no further settings;
//! 4. settle the hook secret and the port against the hook state file in the
//!    data directory: reuse the secret recorded there, and bind the port the
//!    previous launch recorded, falling back to a free `127.0.0.1:0` port when
//!    it is taken (an explicit `DELTA_PORT` wins and is not recorded). Both are
//!    written into the configuration before the state is built, since the hook
//!    URLs rendered into each session's settings carry them, and keeping them
//!    stable is what lets a session that survived a restart still reach Delta;
//! 5. build the state and serve on a tokio runtime the shell owns, mint a
//!    one-time code, then record the port where the window's link handlers read
//!    it ([`started_server`]) and navigate the window from the placeholder to
//!    the server with the code, on the main thread. The startup failures the
//!    user has to act on are shown in a message dialog over the placeholder,
//!    any other one in a generic dialog pointing to the log; a failed start
//!    exits 1 once it is dismissed.
//!
//! Steps 1 and 5 are each logged at `info`, so the time a launch spent behind
//! the placeholder can be read from the log.
//! Logging is set up before any of them, to stdout and to a file in the app
//! log directory, at a level a file in the data directory can change
//! ([`logging`]). Before logging, the data directory is created owner-only (or
//! made so): on Linux the log directory and Tauri's webview data sit inside it.
//! Before even that, while the process has a single thread, `DELTA_AUTH_TOKEN`
//! and `DELTA_HOOK_SECRET` are taken out of the environment, so no command the
//! server starts inherits them; step 3 is handed their values. On Linux the
//! launcher's activation token is taken out the same way
//! (`activation_token.rs`), and `WEBKIT_SKIA_GPU_PAINTING_THREADS=0` is set
//! unless the user set it, so the web process starts no GPU painting threads,
//! whose teardown crashes it with the NVIDIA driver (`webkit_gpu_painting.rs`).
//! The commands the server starts inherit that variable.
//!
//! Run as `delta-desktop board <command> …`, the binary is not the app but
//! the command an agent reads and changes boards with (`board_client`), the
//! same as `delta-server board`: a desktop install runs the server in this
//! process, so a session's `delta-board` executes this binary. Usage:
//! `delta-desktop board help`.
//!
//! Links the page follows never take the window away from Delta; [`links`]
//! says where they go instead.
//!
//! The window opens at the size it was left at, fitted to the screen and
//! maximized if it was; the first time, at a size taken from the screen
//! ([`window_size`]).
//!
//! Only one copy runs at a time: launching the app again focuses the running
//! window and exits (see [`focus_running_window`]). On Linux the lock is
//! `tauri-plugin-single-instance`, over the session D-Bus; on macOS it is the
//! shell's own socket in the user's temporary directory (`single_instance`).
//! On Linux the second launch passes its activation token on, so a Wayland
//! compositor lets the window come to the front (`activation_token.rs`).
//!
//! Closing the window ends the process and the server with it. The tmux server
//! on Delta's socket is left running, so the Claude Code sessions open in it
//! keep running, and the next launch re-adopts them before it serves anything.
//! Quitting from the keyboard goes the same way: Cmd-Q from macOS's default
//! application menu, and Ctrl-Q on Linux, which has no menu and gets the
//! shortcut from the shell (`quit_shortcut.rs`) — except while the terminal has
//! focus, where Ctrl-Q goes on to the pane. No menu is installed: replacing
//! macOS's default one would lose its Edit menu and Cmd-C/V/X/A in the page.
//! On Linux the shell also turns the input method's uncommitted text back on
//! in the webview, which wry turns off (`ime_preedit.rs`).
//!
//! Erasing everything from Settings → Storage ends it the other way round: the
//! server stops on its own and returns what it kept ([`serve::ServerStopped`]).
//! The shell then closes the window, shows what was kept in a message dialog,
//! and quits when it is dismissed; as the process ends ([`RunEvent::Exit`]) it
//! removes its own files under the identifier ([`erase`]).
//!
//! Restarting into an installed update (`POST /api/latest-release/restart`)
//! stops the server the same way, for [`serve::ServerStopped::Restart`]: the
//! shell starts a detached process that starts the installed app the
//! installer named (the binary on Linux, the bundle on macOS) once this one
//! has exited ([`relaunch`]), and quits. The tmux server is left running, as
//! when the window is closed, so the new process re-adopts the sessions.

#[cfg(target_os = "linux")]
mod activation_token;
mod erase;
#[cfg(target_os = "linux")]
mod ime_preedit;
mod links;
#[cfg(any(target_os = "linux", test))]
mod linux_title_bar;
mod logging;
mod login_env;
#[cfg(target_os = "macos")]
mod macos_title_bar;
mod placeholder;
#[cfg(any(target_os = "linux", test))]
mod quit_shortcut;
mod relaunch;
#[cfg(any(target_os = "macos", test))]
mod single_instance;
mod started_server;
#[cfg(target_os = "linux")]
mod webkit_gpu_painting;
mod window_size;

use std::panic::{self, AssertUnwindSafe};
use std::sync::Arc;

use tauri::webview::NewWindowResponse;
use tauri::{App, AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_window_state::StateFlags;
use tokio::runtime::{self, Runtime};

use delta_bootstrap::InstalledApp;
use delta_server::{config, open_url, serve, AppState};
use started_server::StartedServer;

/// The window's label and title.
const WINDOW_LABEL: &str = "main";
const WINDOW_TITLE: &str = "Delta";

fn main() {
    // Before the secrets are read, logging is set up or Tauri starts: the
    // board command needs none of them.
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() == Some("board") {
        std::process::exit(board_client::run_in_process(args));
    }

    // First, while this is the process's only thread: both take variables out
    // of the environment, and removing a variable while another thread may read
    // the environment is undefined behaviour — Tauri, the webview, logging and
    // the runtime all start threads. Nothing later removes these variables; the
    // server's configuration is handed the secrets instead
    // (`config::config_from_env_for`).
    let secrets = config::Secrets::take_from_env();
    #[cfg(target_os = "linux")]
    let launch_token = activation_token::take_from_env();
    // Also while single-threaded, and so that the web process WebKitGTK
    // spawns inherits it (`webkit_gpu_painting`).
    #[cfg(target_os = "linux")]
    webkit_gpu_painting::apply_to_env();
    let context = tauri::generate_context!();
    let identifier = context.config().identifier.clone();
    // Before anything writes into the data directory: on Linux the log
    // directory and Tauri's webview data sit inside it, and would otherwise
    // create it with the umask's default mode.
    let data_dir_created = config::create_data_dir_for(&identifier);
    let log_guard = Arc::new(logging::init(&identifier));
    if let Err(err) = data_dir_created {
        // The server's start creates it again and reports a failure to the
        // user; until then, say why it is missing.
        tracing::warn!("{err}");
    }
    #[cfg(target_os = "linux")]
    set_window_app_id(&identifier);
    #[cfg(target_os = "linux")]
    let activation = activation_token::LaunchActivation {
        token: launch_token,
        handoff: activation_token::Handoff::for_app(&identifier),
    };
    #[cfg(target_os = "linux")]
    activation.leave_for_running_instance();
    #[cfg(target_os = "linux")]
    let handoff = activation.handoff.clone();

    let runtime = match Runtime::new() {
        Ok(runtime) => runtime,
        Err(err) => {
            tracing::error!("could not start the async runtime: {err}");
            log_guard.flush();
            std::process::exit(1);
        }
    };

    let app = tauri::Builder::default();
    // Registered first, so a second launch is caught before anything else
    // runs: the single-instance lock tells the running instance and exits,
    // and the `setup` below — which would start a second server on the same
    // database and tmux socket — never runs. See `focus_running_window`.
    //
    // On Linux this is `tauri-plugin-single-instance`, over the session
    // D-Bus. `enableGTKAppId` also makes the GTK application unique on the
    // session bus, but that does not get in the way: plugins are set up while
    // the app is built, before the event loop runs, so a second launch exits
    // here before GTK would forward an `activate` to the running copy.
    #[cfg(target_os = "linux")]
    let app = app.plugin(tauri_plugin_single_instance::init(
        move |app, _argv, _cwd| {
            focus_running_window(
                app,
                handoff.as_ref().and_then(activation_token::Handoff::take),
            );
        },
    ));
    // On macOS the plugin's socket would sit in the shared `/tmp`, so the
    // shell keeps its own lock in the user's temporary directory
    // (`single_instance`).
    #[cfg(target_os = "macos")]
    let app = app.plugin(single_instance::init(focus_running_window));
    let app = app
        // Remembers whether the window is maximized; the size is
        // `window_size`'s own, as the plugin's grows on Linux (see there).
        // After single-instance, so a second launch exits before this loads
        // anything, and the running window is only brought forward.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .manage(erase::EraseExit::default())
        .manage(Arc::clone(&log_guard))
        .manage(window_size::RememberedSize::default())
        .register_uri_scheme_protocol(placeholder::SCHEME, |_context, request| {
            placeholder::respond(&request)
        })
        // Tauri panics on an error returned from here, so every failure is
        // reported (and exits 1) inside the hook instead.
        .setup(move |app| {
            // Only the running instance gets here; a second launch has
            // exited in the single-instance lock.
            #[cfg(target_os = "linux")]
            activation_token::claim(activation);
            logging::warn_if_the_resolver_disagrees(
                app.handle(),
                &app.state::<Arc<logging::LogGuard>>(),
            );
            let started_server = Arc::new(StartedServer::default());
            let runtime_handle = runtime.handle().clone();
            // The runtime serves for the app's whole lifetime.
            app.manage(runtime);
            if let Err(err) = open_window(app, Arc::clone(&started_server)) {
                report_startup_failure(app.handle(), &err, None);
                return Ok(());
            }
            tracing::info!(
                "delta-desktop window shown on the placeholder page; starting the server"
            );
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                start_in_background(
                    &handle,
                    &runtime_handle,
                    &identifier,
                    secrets,
                    &started_server,
                )
            });
            Ok(())
        })
        .build(context);
    let app = match app {
        Ok(app) => app,
        Err(err) => {
            tracing::error!("delta-desktop failed: {err:#}");
            log_guard.flush();
            std::process::exit(1);
        }
    };
    app.run(|handle, event| match event {
        // The erase closes the window before its dialog is up; closing the
        // last window must not end the app before the dialog is dismissed
        // (`code` is `None` for an exit the window's closing asked for).
        RunEvent::ExitRequested {
            code: None, api, ..
        } if handle.state::<erase::EraseExit>().is_marked() => api.prevent_exit(),
        // Every way the app ends comes here, so this is where the window's
        // size is saved (`window_size` lists the exits) and the log file
        // flushed — before the erase removes the directory it is in. Plugins
        // see `Exit` before this callback, so the window-state plugin's file is
        // already written too when the erase removes the config directory they
        // live in.
        RunEvent::Exit => {
            window_size::save(handle);
            handle.state::<Arc<logging::LogGuard>>().flush();
            if handle.state::<erase::EraseExit>().is_marked() {
                erase::remove_app_dirs(handle);
            }
        }
        _ => {}
    });
}

/// Make the identifier the window's app ID, so the desktop tells this build's
/// window apart from another build's (the dev environment's app and the
/// installed one are both an executable named `delta-desktop`).
///
/// GTK 3 takes a Wayland window's app ID (and the X11 `WM_CLASS`) from the
/// program name, not from the GTK application ID that `enableGTKAppId` sets, so
/// the program name has to be set too, before GTK starts. GNOME matches this ID
/// to the desktop entry's `StartupWMClass`.
#[cfg(target_os = "linux")]
fn set_window_app_id(identifier: &str) {
    glib::set_prgname(Some(identifier));
}

/// Bring the running instance's window forward when the app is launched again.
///
/// The desktop app is single-instance. A second copy would start a second
/// server on the same database and tmux socket; worse, the port the first copy
/// holds is the one recorded in the hook state file, so the second would fall
/// back to a fresh port, record that one over it and report the hook endpoint
/// as changed — and the next launch would then find every session the first
/// copy left running unable to reach it. A second launch therefore only focuses
/// the window that is already open. The CLI server is not affected.
///
/// On Linux the window is presented with the activation `token` the second
/// launch left, when it had one (`activation_token::focus`).
fn focus_running_window(app: &AppHandle, #[cfg(target_os = "linux")] token: Option<String>) {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        // Not expected in practice: `setup` builds the window before anything
        // else, and a start that could not build it shows a dialog and exits.
        // The erase destroys the window, then also shows a dialog and exits.
        tracing::info!(
            "delta-desktop was launched again; the running instance has no window to focus"
        );
        return;
    };
    let unminimized = window.unminimize();
    let shown = window.show();
    #[cfg(target_os = "linux")]
    let focused = activation_token::focus(&window, token);
    #[cfg(not(target_os = "linux"))]
    let focused = window.set_focus();
    for (step, result) in [
        ("unminimize", unminimized),
        ("show", shown),
        ("focus", focused),
    ] {
        if let Err(err) = result {
            tracing::warn!("could not {step} the running window on a second launch: {err}");
        }
    }
}

/// Read the login shell's environment and start the server, off the main
/// thread; then show the server in the window, or report why it did not start,
/// on the main thread.
fn start_in_background(
    handle: &AppHandle,
    runtime: &runtime::Handle,
    identifier: &str,
    secrets: config::Secrets,
    started_server: &StartedServer,
) {
    let login_env::LoginEnv {
        vars,
        path_not_imported,
    } = login_env::read_login_env();
    // A panic would otherwise end only this thread and leave the window on the
    // placeholder for good; the panic itself is already logged by the hook.
    let started = panic::catch_unwind(AssertUnwindSafe(|| {
        start_server(handle, runtime, identifier, secrets, vars.clone())
    }))
    .unwrap_or_else(|_| Err(anyhow::anyhow!("the server's start panicked")));
    let main_handle = handle.clone();
    let on_main_thread = match started {
        Ok(Started { port, code }) => {
            started_server.record(port, vars);
            handle.run_on_main_thread(move || show_server(&main_handle, port, &code))
        }
        Err(err) => handle.run_on_main_thread(move || {
            report_startup_failure(&main_handle, &err, path_not_imported.as_ref())
        }),
    };
    if let Err(err) = on_main_thread {
        // The event loop is gone: the app is already quitting.
        tracing::warn!("could not hand the end of the start to the main thread: {err}");
    }
}

/// Navigate the window from the placeholder to the server on `port`, opening
/// the page with the one-time `code`. A failure is reported like any other
/// failed start.
fn show_server(handle: &AppHandle, port: u16, code: &str) {
    let Some(window) = handle.get_webview_window(WINDOW_LABEL) else {
        tracing::info!(port, "the window was closed before the server was up");
        return;
    };
    let navigated = server_url(port, code).and_then(|url| Ok(window.navigate(url)?));
    match navigated {
        Ok(()) => tracing::info!(port, "delta-desktop window navigating to the server"),
        Err(err) => report_startup_failure(
            handle,
            &err.context("could not show the server in the window"),
            None,
        ),
    }
}

/// The URL the window opens: the server's root on the loopback `port`, with
/// the one-time `code` in the fragment, which the page trades for the bearer
/// token.
fn server_url(port: u16, code: &str) -> anyhow::Result<Url> {
    Ok(open_url::code_url(&open_url::loopback_origin(port), code).parse()?)
}

/// What a successful start hands the window: the port the server listens on,
/// and a one-time code to open the page with.
struct Started {
    port: u16,
    code: String,
}

/// Build the configuration and state, and start serving. Returns the port the
/// server listens on and a fresh one-time code. `secrets` are the ones `main`
/// took out of the environment; `child_env` is set on every command the server
/// starts.
fn start_server(
    handle: &AppHandle,
    runtime: &runtime::Handle,
    identifier: &str,
    secrets: config::Secrets,
    child_env: Vec<(String, String)>,
) -> anyhow::Result<Started> {
    let mut config = config::config_from_env_for(identifier, secrets)?;
    config.child_env = child_env;
    tracing::info!(
        identifier = %config.identifier,
        data_dir = %config.data_dir,
        tmux_socket = %config.tmux_socket,
        "delta-desktop data directory"
    );

    let mut hook_state = config::adopt_persisted_hook_secret(&mut config)?;
    let listener = runtime.block_on(serve::bind_app_listener(
        &mut config,
        config::port_from_env(),
        &mut hook_state,
    ))?;
    tracing::info!(
        state_file = %hook_state.path().display(),
        hook_endpoint_change = ?config.hook_endpoint_change,
        "delta-desktop hook endpoint settled"
    );

    delta_server::log_claude_version(&config.launch.claude_bin, &config.child_env);
    let state = runtime.block_on(AppState::build(&config))?;
    let code = state.mint_one_time_code();

    let handle = handle.clone();
    runtime.spawn(async move {
        match serve::serve(state, listener).await {
            Ok(stopped) => {
                stopped.log();
                match stopped {
                    // Erased from Settings → Storage: the server has deleted
                    // its data directory, and the app has nothing left to show.
                    serve::ServerStopped::Erased(report) => {
                        quit_after_erase(&handle, erase::report_message(report.kept_items()));
                    }
                    // An update was installed over the app: start the
                    // installed app once this process has exited, and exit.
                    serve::ServerStopped::Restart(restart) => {
                        restart_into_update(&handle, &restart.app)
                    }
                }
            }
            Err(err) => {
                tracing::error!("delta-server stopped: {err:#}");
                handle.exit(1);
            }
        }
    });
    Ok(Started {
        port: config.port,
        code,
    })
}

/// Close the window, show what the erase kept, and exit 0 once the dialog is
/// dismissed. The exit is marked as an erase first, which `main`'s run loop
/// acts on.
fn quit_after_erase(handle: &AppHandle, message: String) {
    handle.state::<erase::EraseExit>().mark();
    if let Some(window) = handle.get_webview_window(WINDOW_LABEL) {
        // Destroyed rather than closed: the webview must be gone before the
        // process ends, and nothing may veto it.
        if let Err(err) = window.destroy() {
            tracing::warn!("could not close the window after the erase: {err}");
        }
    }
    let exit_handle = handle.clone();
    handle
        .dialog()
        .message(message)
        .title("Delta erased everything")
        .kind(MessageDialogKind::Info)
        .show(move |_| exit_handle.exit(0));
}

/// Start the installed `app` once this process has exited, then exit 0.
///
/// When it cannot be started, say so in a dialog and exit 0 once it is
/// dismissed: the update is installed either way, so starting Delta again
/// from the menu runs it.
fn restart_into_update(handle: &AppHandle, app: &InstalledApp) {
    let relaunched = relaunch::relaunch_after_exit(app).map_err(|err| {
        let path = match app {
            InstalledApp::Executable(path) | InstalledApp::Bundle(path) => path,
        };
        format!("could not start {}: {err}", path.display())
    });
    match relaunched {
        Ok(()) => {
            tracing::info!("restarting into the installed update");
            handle.exit(0);
        }
        Err(cause) => {
            tracing::error!("the update is installed, but Delta {cause}");
            let exit_handle = handle.clone();
            let mut dialog = handle
                .dialog()
                .message(format!(
                    "The update is installed, but Delta could not start again ({cause}). \
                     Start Delta again yourself."
                ))
                .title("Delta could not restart")
                .kind(MessageDialogKind::Warning);
            if let Some(window) = handle.get_webview_window(WINDOW_LABEL) {
                dialog = dialog.parent(&window);
            }
            dialog.show(move |_| exit_handle.exit(0));
        }
    }
}

/// Open the window on the placeholder page. Its link handlers read the
/// server's port and the link opener's environment from `started_server`,
/// which the background start fills in.
fn open_window(app: &App, started_server: Arc<StartedServer>) -> anyhow::Result<()> {
    let url = placeholder::url()?;
    let navigation_server = Arc::clone(&started_server);
    let builder = WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::CustomProtocol(url))
        .title(WINDOW_TITLE)
        .inner_size(
            window_size::FALLBACK_SIZE.width,
            window_size::FALLBACK_SIZE.height,
        )
        .min_inner_size(window_size::MIN_SIZE.width, window_size::MIN_SIZE.height)
        .on_navigation(move |url| load_in_window(url, &navigation_server))
        .on_new_window(move |url, _features| {
            open_in_browser(
                &url,
                links::classify(&url, started_server.port()),
                started_server.opener_env(),
            );
            NewWindowResponse::Deny
        });
    #[cfg(target_os = "macos")]
    let builder = macos_title_bar::style(builder);
    #[cfg(target_os = "linux")]
    let terminal_focus = quit_shortcut::TerminalFocus::default();
    #[cfg(target_os = "linux")]
    let builder = quit_shortcut::style(builder, terminal_focus.clone());
    let window = builder.build()?;
    window_size::fit_window_size(app.handle(), &window);
    #[cfg(target_os = "macos")]
    macos_title_bar::install_drag_strip(&window)?;
    // Without the shortcut the app still quits by closing the window.
    #[cfg(target_os = "linux")]
    if let Err(err) = quit_shortcut::install(&window, terminal_focus) {
        tracing::warn!("could not install the Ctrl-Q shortcut: {err:#}");
    }
    // Without it the title bar keeps the desktop's colours.
    #[cfg(target_os = "linux")]
    if let Err(err) = linux_title_bar::install(&window) {
        tracing::warn!("could not give the title bar the page's colours: {err:#}");
    }
    // Without it the IME still commits text; only the text being composed is
    // not drawn.
    #[cfg(target_os = "linux")]
    if let Err(err) = ime_preedit::enable(&window) {
        tracing::warn!("could not re-enable the IME's uncommitted text: {err:#}");
    }
    Ok(())
}

/// Whether a navigation stays in the window; one that does not is opened in the
/// default browser or refused.
fn load_in_window(url: &Url, started_server: &StartedServer) -> bool {
    let port = started_server.port();
    if placeholder::is_return_after_start(url, port) {
        tracing::info!(url = %url, "refused to go back to the placeholder page");
        return false;
    }
    let kind = links::classify(url, port);
    if kind == links::LinkKind::OwnOrigin {
        return true;
    }
    open_in_browser(url, kind, started_server.opener_env());
    false
}

/// Open a web link in the default browser; refuse and log anything else,
/// including the placeholder page, which only the window can show.
fn open_in_browser(url: &Url, kind: links::LinkKind, opener_env: &[(String, String)]) {
    match kind {
        links::LinkKind::OwnOrigin if placeholder::is_placeholder(url) => {
            tracing::warn!(url = %url, "refused to open the placeholder page in the browser");
        }
        links::LinkKind::OwnOrigin | links::LinkKind::Web => {
            links::open_externally(url, opener_env)
        }
        links::LinkKind::NotWeb => {
            tracing::warn!(url = %url, "refused to open a link that is not a web link");
        }
    }
}

/// Show a user-facing startup error in a dialog
/// ([`show_startup_failure_dialog`]). Any other error is logged and, when the
/// window exists, a generic dialog points to the log so that "Starting Delta…"
/// does not vanish unexplained; without a window it exits 1 straight away. A
/// missing command is explained by the login shell's `PATH` not having been
/// read, when it was not.
fn report_startup_failure(
    handle: &AppHandle,
    err: &anyhow::Error,
    path_not_imported: Option<&login_env::PathNotImported>,
) {
    match serve::user_facing_startup_error(err) {
        Some(message) => {
            let message = match path_not_imported {
                Some(not_imported) => not_imported.explain(message, err),
                None => message,
            };
            tracing::error!("delta-desktop: {message}");
            show_startup_failure_dialog(handle, message);
        }
        None => {
            tracing::error!("delta-desktop could not start: {err:#}");
            if handle.get_webview_window(WINDOW_LABEL).is_some() {
                show_startup_failure_dialog(
                    handle,
                    "Delta could not start. See the log for details.".to_owned(),
                );
            } else {
                handle.exit(1);
            }
        }
    }
}

/// Show a startup failure in an error dialog, over the window when there is
/// one, and exit 1 when it is dismissed.
fn show_startup_failure_dialog(handle: &AppHandle, message: String) {
    let mut dialog = handle
        .dialog()
        .message(message)
        .title("Delta could not start")
        .kind(MessageDialogKind::Error);
    if let Some(window) = handle.get_webview_window(WINDOW_LABEL) {
        dialog = dialog.parent(&window);
    }
    let exit_handle = handle.clone();
    dialog.show(move |_| exit_handle.exit(1));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_opens_the_app_with_a_one_time_code() {
        let url = server_url(51234, "abc123").unwrap();
        assert_eq!(url.as_str(), "http://127.0.0.1:51234/#code=abc123");
        assert_eq!(url.fragment(), Some("code=abc123"));
        assert_eq!(
            links::classify(&url, Some(51234)),
            links::LinkKind::OwnOrigin,
            "the URL with the code is the app, so the window keeps it"
        );
    }
}
