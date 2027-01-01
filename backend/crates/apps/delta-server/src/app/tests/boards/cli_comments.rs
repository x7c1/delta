//! The agent's board command lists, starts, reads and replies to the
//! discussions of a board, and `show` counts those awaiting its reply.

use delta_model::{CommentAuthor, CommentBody, CommentTarget, DiscussionId};
use delta_usecase::{DiscussionStore, NewComment};

use super::cli::Served;
use super::*;

#[tokio::test(flavor = "multi_thread")]
async fn the_command_holds_discussions_on_nodes_and_edges() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Plan");
    let workdir = served.workdir().to_owned();
    let batch = serde_json::json!({ "ops": [
        { "op": "add-node", "id": "api", "label": "API" },
        { "op": "add-node", "id": "q", "label": "Queue" },
        { "op": "add-edge", "id": "e-1", "from": "api", "to": "q", "label": "enqueues" },
    ] });
    let (code, _, stderr) = served
        .run(&workdir, &["apply", "a.board.json"], &batch.to_string())
        .await;
    assert_eq!(code, 0, "{stderr}");

    let (code, listed, stderr) = served
        .run(&workdir, &["comments", "a.board.json"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(listed, "no discussions on this board\n");

    let (code, started, stderr) = served
        .run(
            &workdir,
            &[
                "comment",
                "a.board.json",
                "e-1",
                "--body",
                "Sync or\nasync?",
            ],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    let discussion = started
        .strip_prefix("started discussion ")
        .and_then(|rest| rest.split_whitespace().next())
        .unwrap_or_else(|| panic!("{started}"))
        .to_owned();
    assert_eq!(
        started,
        format!(
            "started discussion {discussion} on edge e-1 \"API\" -> \"Queue\" \"enqueues\"\n\
             board: a.board.json\n\
             comment 1: Sync or async?\n"
        )
    );

    // A person answers, written straight to the store as the browser's
    // endpoint would; `show` then counts the discussion as awaiting the agent's
    // reply.
    let answered = served
        .state
        .interactor()
        .store()
        .add_comment(
            &"b-a".into(),
            &DiscussionId::from(discussion.as_str()),
            NewComment {
                author: CommentAuthor::Person,
                session_id: &"sess-cli".into(),
                body: &CommentBody::parse("Async.".to_owned()).unwrap(),
            },
        )
        .await
        .unwrap();
    assert!(answered);
    let (code, shown, stderr) = served.run(&workdir, &["show", "a.board.json"], "").await;
    assert_eq!(code, 0, "{stderr}");
    assert!(
        shown.starts_with(
            "board b-a  Plan\n\
             1 discussion awaits your reply; run delta-board comments\n"
        ),
        "{shown}"
    );

    let (code, listed, stderr) = served
        .run(&workdir, &["comments", "a.board.json"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert!(
        listed.starts_with(&format!(
            "{discussion}  edge e-1 \"API\" -> \"Queue\" \"enqueues\"  2 comments, last by person at "
        )) && listed.ends_with(", awaiting your reply\n"),
        "{listed}"
    );

    let (code, replied, stderr) = served
        .run(
            &workdir,
            &[
                "reply",
                "a.board.json",
                &discussion,
                "--body",
                "Then a queue it is.",
            ],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert_eq!(
        replied,
        format!(
            "replied in discussion {discussion} on edge e-1 \"API\" -> \"Queue\" \"enqueues\"\n\
             board: a.board.json\n\
             comment 3: Then a queue it is.\n"
        )
    );

    // From its own last comment on, and the same however often it is read.
    for _ in 0..2 {
        let (code, read, stderr) = served
            .run(&workdir, &["discussion", "a.board.json", &discussion], "")
            .await;
        assert_eq!(code, 0, "{stderr}");
        let lines: Vec<&str> = read.lines().collect();
        assert_eq!(
            lines[1],
            "2 earlier comments not shown; add --all to read from the start"
        );
        assert!(lines[2].starts_with("you  "), "{read}");
        assert_eq!(lines[3..], ["    Then a queue it is."]);
    }

    let (code, read, stderr) = served
        .run(
            &workdir,
            &["discussion", "a.board.json", &discussion, "--all"],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    let lines: Vec<&str> = read.lines().collect();
    assert_eq!(
        lines[0],
        format!("discussion {discussion}  edge e-1 \"API\" -> \"Queue\" \"enqueues\"")
    );
    assert!(lines[1].starts_with("you  "), "{read}");
    assert_eq!(lines[2..4], ["    Sync or", "    async?"]);
    assert!(lines[4].starts_with("person  "), "{read}");
    assert_eq!(lines[5], "    Async.");
    assert!(lines[6].starts_with("you  "), "{read}");
    assert_eq!(lines[7], "    Then a queue it is.");
    assert_eq!(lines.len(), 8, "no longer awaiting: {read}");

    let (code, started, stderr) = served
        .run(
            &workdir,
            &["comment", "a.board.json", "api", "--body", "Why?"],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert!(started.contains(" on node api \"API\"\n"), "{started}");

    let (code, stdout, stderr) = served
        .run(
            &workdir,
            &["comment", "a.board.json", "ghost", "--body", "?"],
            "",
        )
        .await;
    assert_eq!(code, 1);
    assert!(stdout.is_empty(), "{stdout}");
    assert!(stderr.contains("no node has id \"ghost\""), "{stderr}");

    let (code, _, stderr) = served
        .run(
            &workdir,
            &["reply", "a.board.json", &discussion, "--body", " "],
            "",
        )
        .await;
    assert_eq!(code, 1);
    assert!(stderr.contains("the comment is empty"), "{stderr}");
}

/// A discussion is new to a session whose agent has not written in it, whatever
/// another session's agent has.
#[tokio::test(flavor = "multi_thread")]
async fn a_discussion_only_another_sessions_agent_wrote_in_is_read_whole() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Plan");
    let workdir = served.workdir().to_owned();
    let (code, _, stderr) = served
        .run(
            &workdir,
            &["add-node", "a.board.json", "--id", "api", "--label", "API"],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    let store = served.state.interactor().store();
    let discussion = DiscussionId::from("t-other");
    let other = "sess-other".into();
    let started = store
        .start_discussion(
            &"b-a".into(),
            &discussion,
            &CommentTarget::Node("api".into()),
            NewComment {
                author: CommentAuthor::Person,
                session_id: &other,
                body: &CommentBody::parse("Why?".to_owned()).unwrap(),
            },
        )
        .await
        .unwrap();
    assert!(started);
    let answered = store
        .add_comment(
            &"b-a".into(),
            &discussion,
            NewComment {
                author: CommentAuthor::Agent,
                session_id: &other,
                body: &CommentBody::parse("It is the entry.".to_owned()).unwrap(),
            },
        )
        .await
        .unwrap();
    assert!(answered);

    let (code, read, stderr) = served
        .run(&workdir, &["discussion", "a.board.json", "t-other"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert!(read.contains("    Why?\n"), "{read}");
    assert!(!read.contains("not shown"), "{read}");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_command_starts_a_discussion_on_a_lane_and_asks_which_when_ids_are_shared() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Plan");
    let workdir = served.workdir().to_owned();
    let batch = serde_json::json!({ "ops": [
        { "op": "add-lane", "id": "backend", "label": "Backend" },
        { "op": "add-lane", "id": "api", "label": "API team" },
        { "op": "add-node", "id": "api", "label": "API" },
    ] });
    let (code, _, stderr) = served
        .run(&workdir, &["apply", "a.board.json"], &batch.to_string())
        .await;
    assert_eq!(code, 0, "{stderr}");

    let comment = |args: &'static [&'static str]| {
        let (served, workdir) = (&served, &workdir);
        async move {
            let args = [&["comment", "a.board.json"], args, &["--body", "Whose?"]].concat();
            served.run(workdir, &args, "").await
        }
    };
    let (code, started, stderr) = comment(&["backend"]).await;
    assert_eq!(code, 0, "{stderr}");
    assert!(
        started.contains(" on lane backend \"Backend\"\n"),
        "{started}"
    );

    let (code, _, stderr) = comment(&["api"]).await;
    assert_ne!(code, 0);
    assert!(
        stderr.contains("give --node, --edge, --lane or --group"),
        "{stderr}"
    );
    let (code, started, stderr) = comment(&["api", "--lane"]).await;
    assert_eq!(code, 0, "{stderr}");
    assert!(started.contains(" on lane api \"API team\"\n"), "{started}");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_command_starts_a_discussion_on_a_group_and_asks_which_when_a_node_has_its_id() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Network");
    let workdir = served.workdir().to_owned();
    let batch = serde_json::json!({ "ops": [
        { "op": "add-group", "id": "vpc", "label": "VPC" },
        { "op": "add-group", "id": "api", "label": "API subnet", "group": "vpc" },
        { "op": "add-node", "id": "api", "label": "API", "group": "api" },
    ] });
    let (code, _, stderr) = served
        .run(&workdir, &["apply", "a.board.json"], &batch.to_string())
        .await;
    assert_eq!(code, 0, "{stderr}");

    let comment = |args: &'static [&'static str]| {
        let (served, workdir) = (&served, &workdir);
        async move {
            let args = [&["comment", "a.board.json"], args, &["--body", "Shared?"]].concat();
            served.run(workdir, &args, "").await
        }
    };
    let (code, started, stderr) = comment(&["vpc"]).await;
    assert_eq!(code, 0, "{stderr}");
    assert!(started.contains(" on group vpc \"VPC\"\n"), "{started}");

    let (code, stdout, stderr) = comment(&["api"]).await;
    assert_eq!(code, 1);
    assert!(stdout.is_empty(), "{stdout}");
    assert!(
        stderr.contains("give --node, --edge, --lane or --group"),
        "{stderr}"
    );
    let (code, started, stderr) = comment(&["api", "--group"]).await;
    assert_eq!(code, 0, "{stderr}");
    assert!(
        started.contains(" on group api \"API subnet\"\n"),
        "{started}"
    );
}

/// `comments` leaves out the discussions the person resolved, and `--all` lists
/// them, marked; `discussion` says a discussion is resolved.
#[tokio::test(flavor = "multi_thread")]
async fn the_command_leaves_out_resolved_discussions_unless_asked_for_all() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Plan");
    let workdir = served.workdir().to_owned();
    let (code, _, stderr) = served
        .run(
            &workdir,
            &["add-node", "a.board.json", "--id", "api", "--label", "API"],
            "",
        )
        .await;
    assert_eq!(code, 0, "{stderr}");
    let store = served.state.interactor().store();
    let person = "sess-person".into();
    for discussion in ["t-open", "t-done"] {
        let started = store
            .start_discussion(
                &"b-a".into(),
                &DiscussionId::from(discussion),
                &CommentTarget::Node("api".into()),
                NewComment {
                    author: CommentAuthor::Person,
                    session_id: &person,
                    body: &CommentBody::parse("Why?".to_owned()).unwrap(),
                },
            )
            .await
            .unwrap();
        assert!(started);
    }
    // Resolved as the browser's endpoint resolves it.
    assert!(store
        .set_discussion_resolved(&"b-a".into(), &DiscussionId::from("t-done"), true)
        .await
        .unwrap());

    let (code, listed, stderr) = served
        .run(&workdir, &["comments", "a.board.json"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    let lines: Vec<&str> = listed.lines().collect();
    assert_eq!(lines.len(), 1, "{listed}");
    assert!(lines[0].starts_with("t-open  "), "{listed}");
    assert!(lines[0].ends_with(", awaiting your reply"), "{listed}");

    let (code, listed, stderr) = served
        .run(&workdir, &["comments", "a.board.json", "--all"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    let lines: Vec<&str> = listed.lines().collect();
    assert_eq!(lines.len(), 2, "{listed}");
    assert!(lines[0].starts_with("t-open  "), "{listed}");
    assert!(lines[1].starts_with("t-done  "), "{listed}");
    assert!(lines[1].ends_with(", resolved by the user"), "{listed}");
    assert!(!lines[1].contains("awaiting"), "{listed}");

    let (code, read, stderr) = served
        .run(&workdir, &["discussion", "a.board.json", "t-done"], "")
        .await;
    assert_eq!(code, 0, "{stderr}");
    assert!(read.ends_with("    Why?\nresolved by the user\n"), "{read}");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_old_name_of_the_discussion_command_is_refused_with_the_usage() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Plan");
    let workdir = served.workdir().to_owned();

    let (code, stdout, stderr) = served
        .run(&workdir, &["thread", "a.board.json", "t-1"], "")
        .await;
    assert_ne!(code, 0);
    assert_eq!(stdout, "");
    assert!(
        stderr.starts_with("delta-board: unknown command: thread\nusage: delta-board list\n"),
        "{stderr}"
    );
    assert!(
        stderr.contains("delta-board discussion <board> <discussion-id> [--all]"),
        "{stderr}"
    );
}
