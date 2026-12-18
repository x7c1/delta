//! The agent's board command (`board_client`, `delta-server board`) against
//! a server listening on a real loopback port.

use std::path::{Path, PathBuf};

use board_client::{Credentials, CREDENTIALS_VAR};

use super::*;
use crate::socket_limits::test_client::serve;

/// A server with one session working in a temporary directory, and a
/// credentials file for the session's board token.
struct Served {
    state: AppState,
    workdir: tempfile::TempDir,
    /// Holds the credentials file, apart from the working directory.
    _credentials_dir: tempfile::TempDir,
    credentials_file: PathBuf,
}

impl Served {
    async fn start() -> Served {
        let state = test_state().await;
        let workdir = tempfile::tempdir().unwrap();
        let token = session_in(&state, "sess-cli", workdir.path()).await;
        let port = serve(router(state.clone())).await;
        let credentials_dir = tempfile::tempdir().unwrap();
        let credentials_file = credentials_dir.path().join("board-credentials.json");
        let credentials = Credentials {
            url: format!("http://127.0.0.1:{port}"),
            token,
            workdir: workdir.path().to_string_lossy().into_owned(),
        };
        std::fs::write(&credentials_file, credentials.render()).unwrap();
        {
            use std::os::unix::fs::PermissionsExt as _;
            std::fs::set_permissions(&credentials_file, std::fs::Permissions::from_mode(0o600))
                .unwrap();
        }
        Served {
            state,
            workdir,
            _credentials_dir: credentials_dir,
            credentials_file,
        }
    }

    fn workdir(&self) -> &Path {
        self.workdir.path()
    }

    /// Run the command `args` in `current_dir` with `stdin`, off the async
    /// runtime (its requests block), returning the exit code, stdout and
    /// stderr.
    async fn run(&self, current_dir: &Path, args: &[&str], stdin: &str) -> (i32, String, String) {
        let credentials_file = self.credentials_file.clone();
        let current_dir = current_dir.to_owned();
        let args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
        let stdin = stdin.to_owned();
        tokio::task::spawn_blocking(move || {
            let (mut stdout, mut stderr) = (Vec::new(), Vec::new());
            let env = |name: &str| {
                (name == CREDENTIALS_VAR).then(|| credentials_file.clone().into_os_string())
            };
            let code = board_client::run(
                args,
                &env,
                &current_dir,
                &mut stdin.as_bytes(),
                &mut stdout,
                &mut stderr,
            );
            (
                code,
                String::from_utf8(stdout).unwrap(),
                String::from_utf8(stderr).unwrap(),
            )
        })
        .await
        .unwrap()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_command_creates_and_changes_a_board() {
    let served = Served::start().await;
    let docs = served.workdir().join("docs");
    std::fs::create_dir(&docs).unwrap();

    let (code, created, stderr) = served
        .run(
            &docs,
            &["create", "orders.board.json", "--title", "Orders"],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert!(created.starts_with("created board b-"), "{created}");
    assert!(
        created.ends_with("  Orders  at orders.board.json\n"),
        "{created}"
    );

    let batch = serde_json::json!({
        "ops": [
            { "op": "add-node", "id": "customer", "label": "Customer", "note": "buys books" },
            { "op": "add-node", "id": "order", "label": "Order" },
            { "op": "add-edge", "from": "customer", "to": "order", "label": "places" },
        ]
    });
    // From the working directory itself, through `..` that stays inside.
    let (code, applied, stderr) = served
        .run(
            served.workdir(),
            &["apply", "src/../docs/./orders.board.json"],
            &batch.to_string(),
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    let lines: Vec<&str> = applied.lines().collect();
    assert_eq!(lines.len(), 3, "{applied}");
    assert_eq!(lines[..2], ["added node customer", "added node order"]);
    let edge = lines[2]
        .strip_prefix("added edge ")
        .unwrap_or_else(|| panic!("{applied}"));
    assert!(edge.starts_with("e-"), "{edge}");

    let (code, changed, stderr) = served
        .run(
            &docs,
            &[
                "set-node",
                "orders.board.json",
                "order",
                "--label",
                "Purchase",
            ],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(changed, "changed node order\n");

    let (code, shown, stderr) = served.run(&docs, &["show", "orders.board.json"], "").await;
    assert_eq!(code, 0, "{stderr}");
    let id = created
        .strip_prefix("created board ")
        .and_then(|rest| rest.split_whitespace().next())
        .unwrap();
    assert_eq!(
        shown,
        format!(
            "board {id}  Orders\n\
             nodes:\n\
             customer  Customer\n\
             \x20   buys books\n\
             order  Purchase\n\
             edges:\n\
             {edge}  customer -> order  places\n"
        )
    );

    let (code, node, stderr) = served
        .run(&docs, &["show", "orders.board.json", "order"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(
        node,
        format!("order  Purchase\nedges:\n{edge}  <- customer (Customer)  places\n")
    );

    let (code, listed, stderr) = served.run(&docs, &["list"], "").await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(listed, format!("orders.board.json  {id}  Orders\n"));

    // The file on disk holds what the command printed.
    let on_disk = board_file::read(docs.join("orders.board.json")).unwrap();
    assert_eq!(on_disk.id.as_str(), id);
    assert_eq!(on_disk.title, "Orders");
    let labels: Vec<_> = on_disk
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node.label.as_str()))
        .collect();
    assert_eq!(labels, [("customer", "Customer"), ("order", "Purchase")]);
    assert_eq!(on_disk.edges.len(), 1);
    assert_eq!(on_disk.edges[0].id.as_str(), edge);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_command_reports_a_refused_batch_and_a_revoked_token() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "A");
    let before = read(served.workdir().join("a.board.json"));

    let batch = serde_json::json!({
        "ops": [
            { "op": "add-node", "id": "a", "label": "A" },
            { "op": "add-edge", "from": "a", "to": "ghost" },
        ]
    });
    let (code, stdout, stderr) = served
        .run(
            served.workdir(),
            &["apply", "a.board.json"],
            &batch.to_string(),
        )
        .await;
    assert_eq!(code, 1);
    assert!(stdout.is_empty(), "{stdout}");
    assert_eq!(stderr.lines().count(), 1, "{stderr}");
    assert!(
        stderr.starts_with("delta-board: operation 1: ") && stderr.contains("ghost"),
        "{stderr}"
    );
    // Nothing was written.
    assert_eq!(read(served.workdir().join("a.board.json")), before);

    served
        .state
        .board_tokens()
        .revoke(&SessionId::from("sess-cli"));
    let (code, stdout, stderr) = served.run(served.workdir(), &["list"], "").await;
    assert_eq!(code, 1);
    assert!(stdout.is_empty(), "{stdout}");
    assert_eq!(stderr.lines().count(), 1, "{stderr}");
    assert!(stderr.contains("no longer valid"), "{stderr}");
}
