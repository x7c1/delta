//! The agent's board command (`board_client`, `delta-server board`) against
//! a server listening on a real loopback port.

use std::path::{Path, PathBuf};

use board_client::{Credentials, CREDENTIALS_VAR};

use super::*;
use crate::socket_limits::test_client::serve;

/// A server with one session working in a temporary directory, and a
/// credentials file for the session's board token.
pub(super) struct Served {
    pub(super) state: AppState,
    workdir: tempfile::TempDir,
    /// Holds the credentials file, apart from the working directory.
    _credentials_dir: tempfile::TempDir,
    credentials_file: PathBuf,
}

impl Served {
    pub(super) async fn start() -> Served {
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

    pub(super) fn workdir(&self) -> &Path {
        self.workdir.path()
    }

    /// Run the command `args` in `current_dir` with `stdin`, off the async
    /// runtime (its requests block), returning the exit code, stdout and
    /// stderr.
    pub(super) async fn run(
        &self,
        current_dir: &Path,
        args: &[&str],
        stdin: &str,
    ) -> (i32, String, String) {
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
async fn the_command_changes_a_boards_lanes_and_which_nodes_are_in_them() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Plan");
    let workdir = served.workdir().to_owned();
    // The lanes from left to right, and each node with its lane, on disk.
    let on_disk = || {
        let board = board_file::read(workdir.join("a.board.json")).unwrap();
        let lanes: Vec<String> = board
            .lanes
            .iter()
            .map(|lane| format!("{} {}", lane.id.as_str(), lane.label))
            .collect();
        let nodes: Vec<String> = board
            .nodes
            .iter()
            .map(|node| {
                let lane = node.lane.as_ref().map_or("-", |lane| lane.as_str());
                format!("{} {lane}", node.id.as_str())
            })
            .collect();
        (lanes.join(", "), nodes.join(", "))
    };
    let steps: &[(&[&'static str], &str, &str, &str)] = &[
        (
            &["add-lane", "--label", "Depot", "--id", "depot"],
            "added lane depot\n",
            "depot Depot",
            "",
        ),
        (
            &[
                "add-lane", "--label", "Shop", "--id", "shop", "--before", "depot",
            ],
            "added lane shop\n",
            "shop Shop, depot Depot",
            "",
        ),
        (
            &[
                "add-node", "--label", "Pack", "--id", "pack", "--lane", "shop",
            ],
            "added node pack\n",
            "shop Shop, depot Depot",
            "pack shop",
        ),
        (
            &["add-node", "--label", "Bill", "--id", "bill"],
            "added node bill\n",
            "shop Shop, depot Depot",
            "pack shop, bill -",
        ),
        (
            &["set-node", "bill", "--lane", "shop"],
            "changed node bill\n",
            "shop Shop, depot Depot",
            "pack shop, bill shop",
        ),
        (
            &["set-node", "bill", "--no-lane"],
            "changed node bill\n",
            "shop Shop, depot Depot",
            "pack shop, bill -",
        ),
        (
            &["set-lane", "shop", "--label", "Store", "--last"],
            "changed lane shop\n",
            "depot Depot, shop Store",
            "pack shop, bill -",
        ),
        (
            &["set-lane", "shop", "--before", "depot"],
            "changed lane shop\n",
            "shop Store, depot Depot",
            "pack shop, bill -",
        ),
    ];
    let run = |args: &[&'static str]| {
        let mut args = args.to_vec();
        args.insert(1, "a.board.json");
        let (served, workdir) = (&served, &workdir);
        async move {
            let (code, stdout, stderr) = served.run(workdir, &args, "").await;
            assert_eq!(code, 0, "{args:?}: {stderr}");
            stdout
        }
    };
    for (args, printed, lanes, nodes) in steps {
        assert_eq!(run(args).await, *printed, "{args:?}");
        assert_eq!(
            on_disk(),
            (lanes.to_string(), nodes.to_string()),
            "{args:?}"
        );
    }

    assert_eq!(
        run(&["show"]).await,
        "board b-a  Plan\n\
         lanes:\n\
         shop  Store\n\
         depot  Depot\n\
         nodes:\n\
         pack  Pack  [lane shop]\n\
         bill  Bill\n\
         edges:\n"
    );
    assert_eq!(
        run(&["show", "pack"]).await,
        "pack  Pack  [lane shop (Store)]\nedges:\n"
    );

    assert_eq!(run(&["rm-lane", "depot"]).await, "removed lane depot\n");
    assert_eq!(
        run(&["rm-lane", "shop"]).await,
        "removed lane shop, leaving in no lane: pack\n"
    );
    assert_eq!(on_disk(), (String::new(), "pack -, bill -".to_owned()));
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

#[tokio::test(flavor = "multi_thread")]
async fn the_command_tells_what_the_user_changed_since_it_last_looked() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Plan");
    let workdir = served.workdir().to_owned();
    let person = |batch: serde_json::Value| {
        let state = served.state.clone();
        async move {
            let (status, _) = send(
                &state,
                Some(&bearer()),
                "POST",
                "/api/sessions/sess-cli/board/ops?path=a.board.json",
                Some(serde_json::json!({ "ops": batch })),
            )
            .await;
            assert_eq!(status, StatusCode::OK);
        }
    };

    let (code, shown, stderr) = served.run(&workdir, &["show", "a.board.json"], "").await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(shown, "board b-a  Plan\nnodes:\nedges:\n");

    person(serde_json::json!([
        { "op": "add-node", "id": "api", "label": "API" },
        { "op": "add-node", "id": "q", "label": "Queue" },
        { "op": "add-edge", "from": "api", "to": "q", "label": "enqueues" },
    ]))
    .await;
    let (code, _, stderr) = served
        .run(
            &workdir,
            &["set-node", "a.board.json", "q", "--label", "Jobs"],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    person(serde_json::json!([
        { "op": "set-node", "id": "api", "label": "API server" },
    ]))
    .await;

    let (code, shown, stderr) = served.run(&workdir, &["show", "a.board.json"], "").await;
    assert_eq!(code, 0, "{stderr}");
    assert!(
        shown.starts_with(
            "board b-a  Plan\n\
             4 changes by the user since you last looked; run delta-board changes\n"
        ),
        "{shown}"
    );

    let (code, changes, stderr) = served.run(&workdir, &["changes", "a.board.json"], "").await;
    assert_eq!(code, 0, "{stderr}");
    let lines: Vec<&str> = changes.lines().collect();
    assert_eq!(lines.len(), 4, "{changes}");
    assert_eq!(lines[0], "person  added node api \"API\"");
    assert_eq!(lines[1], "person  added node q \"Queue\"");
    assert!(
        lines[2].starts_with("person  added edge e-")
            && lines[2].ends_with(" \"API\" -> \"Queue\" \"enqueues\""),
        "{changes}"
    );
    assert_eq!(
        lines[3],
        "person  renamed node api \"API\" -> \"API server\""
    );

    let (code, again, _) = served.run(&workdir, &["changes", "a.board.json"], "").await;
    assert_eq!(code, 0);
    assert_eq!(again, "no changes by the user since you last looked\n");
    let (_, shown, _) = served.run(&workdir, &["show", "a.board.json"], "").await;
    assert!(!shown.contains("since you last looked"), "{shown}");

    let (code, all, stderr) = served
        .run(&workdir, &["changes", "a.board.json", "--all"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(all, "no changes since you last looked\n");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_command_and_the_browser_change_a_boards_title_and_both_are_recorded() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Plan");
    let workdir = served.workdir().to_owned();
    let title_on_disk = || board_file::read(workdir.join("a.board.json")).unwrap();

    let (code, changed, stderr) = served
        .run(
            &workdir,
            &["set-board", "a.board.json", "--title", "Checkout"],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(changed, "changed the title of board b-a\n");
    let on_disk = title_on_disk();
    assert_eq!(on_disk.title, "Checkout");
    assert_eq!(on_disk.id.as_str(), "b-a");

    // The same operation in a batch, beside a node.
    let batch = serde_json::json!({
        "ops": [
            { "op": "add-node", "id": "api", "label": "API" },
            { "op": "set-board", "title": "Checkout flow" },
        ]
    });
    let (code, applied, stderr) = served
        .run(&workdir, &["apply", "a.board.json"], &batch.to_string())
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(applied, "added node api\nchanged the title of board b-a\n");
    assert_eq!(title_on_disk().title, "Checkout flow");

    // An empty or multi-line title is refused and writes nothing.
    for title in ["  ", "one\ntwo"] {
        let (code, stdout, stderr) = served
            .run(
                &workdir,
                &["set-board", "a.board.json", "--title", title],
                "",
            )
            .await;
        assert_eq!(code, 1, "{title:?}");
        assert!(stdout.is_empty(), "{stdout}");
        assert!(stderr.contains("the board title"), "{stderr}");
    }
    assert_eq!(title_on_disk().title, "Checkout flow");

    // The person retitles it in the pane.
    let (status, body) = send(
        &served.state,
        Some(&bearer()),
        "POST",
        "/api/sessions/sess-cli/board/ops?path=a.board.json",
        Some(serde_json::json!({ "ops": [{ "op": "set-board", "title": "Orders" }] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["applied"],
        serde_json::json!([{ "kind": "board-set", "id": "b-a" }])
    );
    assert_eq!(body["board"]["title"], "Orders");
    assert_eq!(body["board"]["id"], "b-a");
    let on_disk = title_on_disk();
    assert_eq!(on_disk.title, "Orders");
    assert_eq!(on_disk.id.as_str(), "b-a");
    assert!(workdir.join("a.board.json").exists());

    // Recorded with who made each change.
    let (code, all, stderr) = served
        .run(&workdir, &["changes", "a.board.json", "--all"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(
        all,
        "agent   retitled the board \"Plan\" -> \"Checkout\"\n\
         agent   added node api \"API\"\n\
         agent   retitled the board \"Checkout\" -> \"Checkout flow\"\n\
         person  retitled the board \"Checkout flow\" -> \"Orders\"\n"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn the_command_deletes_a_board_file_and_nothing_else() {
    let served = Served::start().await;
    let docs = served.workdir().join("docs");
    std::fs::create_dir(&docs).unwrap();
    board_file_at(&docs, "a.board.json", "b-a", "A");
    board_file_at(&docs, "b.board.json", "b-b", "B");
    let mut events = served.state.subscribe();

    let (code, deleted, stderr) = served.run(&docs, &["rm-board", "a.board.json"], "").await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(deleted, "deleted board at a.board.json\n");
    assert!(!docs.join("a.board.json").exists());
    assert!(docs.join("b.board.json").exists());
    let mut announced = Vec::new();
    while let Ok(event) = events.try_recv() {
        if let delta_usecase::SessionEvent::BoardDeleted { path, author, .. } = event {
            announced.push((path, author));
        }
    }
    assert_eq!(
        announced,
        [(
            "docs/a.board.json".to_owned(),
            delta_usecase::BoardChangeAuthor::Agent
        )]
    );

    // Gone already, and a file that is not a board, are refused.
    let (code, stdout, stderr) = served.run(&docs, &["rm-board", "a.board.json"], "").await;
    assert_eq!(code, 1);
    assert!(stdout.is_empty(), "{stdout}");
    assert!(stderr.contains("no file is there"), "{stderr}");
    std::fs::write(docs.join("notes.json"), "{}").unwrap();
    let (code, _, stderr) = served.run(&docs, &["rm-board", "notes.json"], "").await;
    assert_eq!(code, 1);
    assert!(stderr.contains(".board.json"), "{stderr}");
    assert!(docs.join("notes.json").exists());

    let (code, listed, stderr) = served.run(&docs, &["list"], "").await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(listed, "b.board.json  b-b  B\n");
}
