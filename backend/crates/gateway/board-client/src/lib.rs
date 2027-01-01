//! `delta-board`: the command an agent reads and changes boards with.
//!
//! A board is a diagram of nodes and edges, its nodes optionally in lanes and
//! in groups, saved as a `.board.json` file in
//! the session's working directory. The agent reaches the server's board API
//! (`/board/*`) through this command, which the server binaries expose as
//! `delta-server board …` and `delta-desktop board …`; inside a session it
//! goes by `delta-board`.
//!
//! The command finds the server and its credential in the session's
//! [`Credentials`] file, named by [`CREDENTIALS_VAR`]. It resolves each board
//! path the agent gives against the current directory and sends it relative
//! to the session's working directory, refusing one outside it. Each request
//! is a single plain HTTP/1.1 exchange on the loopback interface, so the
//! command needs no HTTP client library, and the request and response bodies
//! are `delta_wire::board_api`'s shapes. The output is plain text with every
//! id visible.
//!
//! [`run`] is the whole command with its inputs and outputs passed in, so a
//! test drives it without a process; [`run_in_process`] runs it on the
//! process's own.

mod board_cli_error;
pub use board_cli_error::BoardCliError;

mod board_server;
mod command;

mod credentials;
pub use credentials::{Credentials, CREDENTIALS_VAR};

mod http_response;
mod output;

mod skill;
pub use skill::SKILL;

mod usage;
mod workspace;

use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::Path;

use delta_wire::board_api::{
    WireBoard, WireBoardOpsRequest, WireCommentRequest, WireCommentTargetKind,
    WireCommentTargetRef, WireCreateBoardRequest, WireStartDiscussionRequest,
};

use board_server::BoardServer;
use command::Command;
use usage::PROGRAM;
use workspace::Workspace;

/// Run the command `args` (the arguments after `board`) in `current_dir`,
/// with `env` looking up environment variables, and return its exit code:
/// `0` on success, `2` for a usage error, `1` for any other failure.
///
/// The result goes to `stdout`; an error goes to `stderr` as one line, with
/// the command's usage after it for a usage error. `apply` reads its batch
/// from `stdin`.
pub fn run(
    args: impl IntoIterator<Item = String>,
    env: &dyn Fn(&str) -> Option<OsString>,
    current_dir: &Path,
    stdin: &mut dyn Read,
    stdout: &mut dyn Write,
    stderr: &mut dyn Write,
) -> i32 {
    let result = Command::parse(args)
        .and_then(|command| execute(command, env, current_dir, stdin))
        .and_then(|text| {
            stdout
                .write_all(text.as_bytes())
                .and_then(|()| stdout.flush())
                .map_err(|source| BoardCliError::Output { source })
        });
    match result {
        Ok(()) => 0,
        Err(err) => {
            // Nothing is left to report a failed write of the error to.
            let _ = match &err {
                BoardCliError::Usage { usage, .. } => {
                    writeln!(stderr, "{PROGRAM}: {err}\n{usage}")
                }
                _ => writeln!(stderr, "{PROGRAM}: {err}"),
            };
            err.exit_code()
        }
    }
}

/// [`run`] with the process's environment, current directory and standard
/// streams.
pub fn run_in_process(args: impl IntoIterator<Item = String>) -> i32 {
    let current_dir = match std::env::current_dir() {
        Ok(dir) => dir,
        Err(err) => {
            eprintln!("{PROGRAM}: could not read the current directory: {err}");
            return 1;
        }
    };
    run(
        args,
        &|name| std::env::var_os(name),
        &current_dir,
        &mut std::io::stdin().lock(),
        &mut std::io::stdout().lock(),
        &mut std::io::stderr().lock(),
    )
}

/// Carry out `command` and return what it prints.
fn execute(
    command: Command,
    env: &dyn Fn(&str) -> Option<OsString>,
    current_dir: &Path,
    stdin: &mut dyn Read,
) -> Result<String, BoardCliError> {
    match command {
        Command::Help => return Ok(usage::help_text()),
        Command::UsageOf(usage) => {
            return Ok(format!("{}\n  {}\n", usage.usage_line(), usage.summary))
        }
        _ => {}
    }
    let credentials = Credentials::load(env)?;
    let workspace = Workspace::new(current_dir, Path::new(&credentials.workdir));
    let server = BoardServer::new(&credentials)?;
    match command {
        Command::Help | Command::UsageOf(_) => unreachable!("answered above"),
        Command::List => Ok(output::listing_text(&server.list()?, &workspace)),
        Command::Create { board, title } => {
            let path = workspace.board_path(&board)?;
            let created = server.create(&WireCreateBoardRequest {
                path: path.clone(),
                title,
            })?;
            Ok(output::created_text(&created, &workspace.display(&path)))
        }
        Command::Show { board, node } => {
            let shown = server.board(&workspace.board_path(&board)?)?;
            let notices = output::Notices {
                unread_changes: shown.unread_changes.unwrap_or(0),
                awaiting_replies: shown.awaiting_replies.unwrap_or(0),
            };
            match node {
                None => Ok(output::board_text(&shown.board, notices)),
                Some(id) => output::node_text(&shown.board, &id, notices),
            }
        }
        Command::Comments { board, all } => {
            let discussions = server.discussions(&workspace.board_path(&board)?, all)?;
            Ok(output::discussions_text(&discussions))
        }
        Command::Comment {
            board,
            target,
            kind,
            body,
        } => {
            let path = workspace.board_path(&board)?;
            let kind = match kind {
                Some(kind) => kind,
                None => target_kind(&server.board(&path)?.board, &target)?,
            };
            let request = WireStartDiscussionRequest {
                target: WireCommentTargetRef { kind, id: target },
                body,
            };
            let started = server.start_discussion(&path, &request)?;
            Ok(output::started_text(&started, &path, &request.body))
        }
        Command::Discussion {
            board,
            discussion,
            all,
        } => {
            let path = workspace.board_path(&board)?;
            let discussion = server.discussion(&path, &discussion, all)?;
            Ok(output::discussion_text(&discussion))
        }
        Command::Reply {
            board,
            discussion,
            body,
        } => {
            let path = workspace.board_path(&board)?;
            let request = WireCommentRequest { body };
            let replied = server.reply(&path, &discussion, &request)?;
            Ok(output::replied_text(&replied, &path, &request.body))
        }
        Command::Changes { board, all } => {
            let changes = server.changes(&workspace.board_path(&board)?, all)?;
            Ok(output::changes_text(&changes, all))
        }
        Command::Remove { board } => {
            let path = workspace.board_path(&board)?;
            server.delete(&path)?;
            Ok(output::deleted_text(&workspace.display(&path)))
        }
        Command::Change { board, op } => {
            let path = workspace.board_path(&board)?;
            let response = server.apply(&path, &WireBoardOpsRequest { ops: vec![op] })?;
            Ok(output::applied_text(&response.applied))
        }
        Command::Apply { board } => {
            let path = workspace.board_path(&board)?;
            let mut text = String::new();
            stdin
                .read_to_string(&mut text)
                .map_err(|source| BoardCliError::StdinUnreadable { source })?;
            let request: WireBoardOpsRequest = serde_json::from_str(&text)
                .map_err(|source| BoardCliError::MalformedBatch { source })?;
            let response = server.apply(&path, &request)?;
            Ok(output::applied_text(&response.applied))
        }
    }
}

/// Whether `id` names a node, an edge, a lane or a group of `board`. An id the
/// board has for none is taken as a node's, for the server to refuse as
/// unknown; one it has for several must be told apart with `--node`, `--edge`,
/// `--lane` or `--group`.
fn target_kind(board: &WireBoard, id: &str) -> Result<WireCommentTargetKind, BoardCliError> {
    let mut kinds = [
        (
            WireCommentTargetKind::Node,
            board.nodes.iter().any(|node| node.id == id),
        ),
        (
            WireCommentTargetKind::Edge,
            board.edges.iter().any(|edge| edge.id == id),
        ),
        (
            WireCommentTargetKind::Lane,
            board.lanes.iter().any(|lane| lane.id == id),
        ),
        (
            WireCommentTargetKind::Group,
            board.groups.iter().any(|group| group.id == id),
        ),
    ]
    .into_iter()
    .filter(|(_, has_id)| *has_id)
    .map(|(kind, _)| kind);
    match (kinds.next(), kinds.next()) {
        (None, _) => Ok(WireCommentTargetKind::Node),
        (Some(kind), None) => Ok(kind),
        (Some(_), Some(_)) => Err(BoardCliError::AmbiguousTarget { id: id.to_owned() }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Run `args` with no session, returning the exit code, stdout and stderr.
    fn run_outside_a_session(args: &[&str]) -> (i32, String, String) {
        let (mut stdout, mut stderr) = (Vec::new(), Vec::new());
        let code = run(
            args.iter().map(|arg| arg.to_string()),
            &|_| None,
            Path::new("/"),
            &mut std::io::empty(),
            &mut stdout,
            &mut stderr,
        );
        (
            code,
            String::from_utf8(stdout).unwrap(),
            String::from_utf8(stderr).unwrap(),
        )
    }

    #[test]
    fn help_needs_no_session() {
        for help in ["help", "--help"] {
            let (code, stdout, stderr) = run_outside_a_session(&[help]);
            assert_eq!(code, 0);
            assert_eq!(stdout, usage::help_text());
            assert!(stderr.is_empty());
        }
    }

    #[test]
    fn a_usage_error_exits_2_with_the_commands_usage() {
        let (code, stdout, stderr) =
            run_outside_a_session(&["set-node", "a.board.json", "n", "--note", "x", "--no-note"]);
        assert_eq!(code, 2);
        assert!(stdout.is_empty());
        assert_eq!(
            stderr,
            "delta-board: --note and --no-note conflict\n\
             usage: delta-board set-node <board> <node-id> [--label <text>] \
             [--note <text> | --no-note] \
             [--lane <lane-id> | --no-lane | --group <group-id> | --no-group]\n"
        );
        let (code, _, stderr) = run_outside_a_session(&["set-edge", "a.board.json", "e-1"]);
        assert_eq!(code, 2);
        assert_eq!(
            stderr,
            "delta-board: give --label, --no-label, --from or --to\n\
             usage: delta-board set-edge <board> <edge-id> [--label <text> | --no-label] \
             [--from <id>] [--to <id>]\n"
        );
        let (code, _, stderr) = run_outside_a_session(&["draw"]);
        assert_eq!(code, 2);
        assert!(stderr.starts_with("delta-board: unknown command: draw\nusage: delta-board list\n"));
    }

    #[test]
    fn a_comments_target_is_what_the_board_has_with_its_id() {
        let board: WireBoard = serde_json::from_value(serde_json::json!({
            "id": "b-1",
            "title": "Network",
            "groups": [
                { "id": "vpc", "label": "VPC", "group": null },
                { "id": "api", "label": "API", "group": "vpc" },
            ],
            "lanes": [{ "id": "ops", "label": "Ops", "group": "vpc" }],
            "nodes": [
                { "id": "api", "label": "API", "note": null, "lane": null, "group": "api" },
                { "id": "db", "label": "DB", "note": null, "lane": "ops", "group": null },
            ],
            "edges": [{ "id": "e-1", "from": "api", "to": "db", "label": null }],
        }))
        .unwrap();
        for (id, kind) in [
            ("vpc", WireCommentTargetKind::Group),
            ("ops", WireCommentTargetKind::Lane),
            ("db", WireCommentTargetKind::Node),
            ("e-1", WireCommentTargetKind::Edge),
            ("ghost", WireCommentTargetKind::Node),
        ] {
            assert_eq!(target_kind(&board, id).unwrap(), kind, "{id}");
        }
        assert_eq!(
            target_kind(&board, "api").unwrap_err().to_string(),
            "more than one of a node, an edge, a lane and a group has id api: give --node, \
             --edge, --lane or --group"
        );
    }

    #[test]
    fn a_command_outside_a_session_exits_1() {
        let (code, stdout, stderr) = run_outside_a_session(&["list"]);
        assert_eq!(code, 1);
        assert!(stdout.is_empty());
        assert!(stderr.contains("only inside a delta session"), "{stderr}");
        assert_eq!(stderr.lines().count(), 1);
    }

    #[test]
    fn a_board_outside_the_workdir_is_refused_before_any_request() {
        let dir = tempfile::tempdir().unwrap();
        let workdir = dir.path().join("repo");
        std::fs::create_dir(&workdir).unwrap();
        // No server listens on this port: reaching for one would fail
        // differently.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let file = dir.path().join("credentials.json");
        let credentials = Credentials {
            url: format!("http://127.0.0.1:{port}"),
            token: "t".into(),
            workdir: workdir.to_string_lossy().into_owned(),
        };
        std::fs::write(&file, credentials.render()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
        }
        let (mut stdout, mut stderr) = (Vec::new(), Vec::new());
        let code = run(
            ["show".to_owned(), "../a.board.json".to_owned()],
            &|name| (name == CREDENTIALS_VAR).then(|| file.clone().into_os_string()),
            &workdir,
            &mut std::io::empty(),
            &mut stdout,
            &mut stderr,
        );
        assert_eq!(code, 1);
        let stderr = String::from_utf8(stderr).unwrap();
        assert!(
            stderr.contains("outside the session's working directory"),
            "{stderr}"
        );
        assert!(stderr.contains(&workdir.display().to_string()), "{stderr}");
    }
}
