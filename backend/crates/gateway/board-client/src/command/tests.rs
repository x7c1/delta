use super::*;

fn parse(args: &[&str]) -> Result<Command, BoardCliError> {
    Command::parse(args.iter().map(|arg| arg.to_string()))
}

fn change(args: &[&str]) -> WireBoardOp {
    match parse(args) {
        Ok(Command::Change { board, op }) => {
            assert_eq!(board, "a.board.json");
            op
        }
        other => panic!("{args:?} parsed to {other:?}"),
    }
}

/// `args` are a usage error whose usage line is that of `command`, or the
/// list of every command when `command` is `None`.
fn assert_usage_error(args: &[&str], command: Option<&str>) {
    match parse(args) {
        Err(BoardCliError::Usage { usage, .. }) => match command {
            Some(name) => assert_eq!(
                usage,
                CommandUsage::of(name).unwrap().usage_line(),
                "{args:?}"
            ),
            None => assert_eq!(usage, all_usage_lines(), "{args:?}"),
        },
        other => panic!("{args:?} parsed to {other:?}"),
    }
}

#[test]
fn help_and_list() {
    assert_eq!(parse(&["help"]).unwrap(), Command::Help);
    assert_eq!(parse(&["--help"]).unwrap(), Command::Help);
    assert_eq!(parse(&["-h"]).unwrap(), Command::Help);
    assert_eq!(parse(&["list"]).unwrap(), Command::List);
    assert_usage_error(&["list", "extra"], Some("list"));
    assert_usage_error(&["help", "extra"], Some("help"));
}

#[test]
fn a_commands_help_flag_asks_for_its_usage() {
    assert_eq!(
        parse(&["set-node", "--help"]).unwrap(),
        Command::UsageOf(CommandUsage::of("set-node").unwrap())
    );
}

#[test]
fn an_unknown_or_missing_command_is_a_usage_error() {
    assert_usage_error(&[], None);
    assert_usage_error(&["draw"], None);
}

#[test]
fn create() {
    assert_eq!(
        parse(&["create", "a.board.json", "--title", "Orders"]).unwrap(),
        Command::Create {
            board: "a.board.json".into(),
            title: "Orders".into(),
        }
    );
    assert_eq!(
        parse(&["create", "--title=Orders", "a.board.json"]).unwrap(),
        Command::Create {
            board: "a.board.json".into(),
            title: "Orders".into(),
        }
    );
    assert_usage_error(&["create", "a.board.json"], Some("create"));
    assert_usage_error(&["create", "--title", "T"], Some("create"));
    assert_usage_error(&["create", "a.board.json", "--title"], Some("create"));
    assert_usage_error(
        &["create", "a.board.json", "--title", "T", "--title", "U"],
        Some("create"),
    );
    assert_usage_error(
        &["create", "a.board.json", "--title", "T", "--label", "L"],
        Some("create"),
    );
}

#[test]
fn show() {
    assert_eq!(
        parse(&["show", "a.board.json"]).unwrap(),
        Command::Show {
            board: "a.board.json".into(),
            node: None,
        }
    );
    assert_eq!(
        parse(&["show", "a.board.json", "order"]).unwrap(),
        Command::Show {
            board: "a.board.json".into(),
            node: Some("order".into()),
        }
    );
    assert_usage_error(&["show"], Some("show"));
    assert_usage_error(&["show", "a.board.json", "order", "more"], Some("show"));
}

#[test]
fn changes() {
    assert_eq!(
        parse(&["changes", "a.board.json"]).unwrap(),
        Command::Changes {
            board: "a.board.json".into(),
            all: false,
        }
    );
    assert_eq!(
        parse(&["changes", "--all", "a.board.json"]).unwrap(),
        Command::Changes {
            board: "a.board.json".into(),
            all: true,
        }
    );
    assert_usage_error(&["changes"], Some("changes"));
    assert_usage_error(
        &["changes", "a.board.json", "b.board.json"],
        Some("changes"),
    );
    assert_usage_error(&["changes", "a.board.json", "--all=yes"], Some("changes"));
    assert_usage_error(
        &["changes", "a.board.json", "--label", "x"],
        Some("changes"),
    );
}

#[test]
fn set_board() {
    assert_eq!(
        change(&["set-board", "a.board.json", "--title", "Checkout"]),
        WireBoardOp::SetBoard {
            title: "Checkout".into(),
        }
    );
    assert_eq!(
        change(&["set-board", "--title=Checkout", "a.board.json"]),
        WireBoardOp::SetBoard {
            title: "Checkout".into(),
        }
    );
    assert_usage_error(&["set-board", "a.board.json"], Some("set-board"));
    assert_usage_error(&["set-board", "--title", "T"], Some("set-board"));
    assert_usage_error(
        &["set-board", "a.board.json", "b-1", "--title", "T"],
        Some("set-board"),
    );
    assert_usage_error(
        &["set-board", "a.board.json", "--title", "T", "--label", "L"],
        Some("set-board"),
    );
}

#[test]
fn rm_board() {
    assert_eq!(
        parse(&["rm-board", "a.board.json"]).unwrap(),
        Command::Remove {
            board: "a.board.json".into(),
        }
    );
    assert_usage_error(&["rm-board"], Some("rm-board"));
    assert_usage_error(
        &["rm-board", "a.board.json", "b.board.json"],
        Some("rm-board"),
    );
    assert_usage_error(
        &["rm-board", "a.board.json", "--title", "T"],
        Some("rm-board"),
    );
}

#[test]
fn add_lane() {
    assert_eq!(
        change(&["add-lane", "a.board.json", "--label", "Shop"]),
        WireBoardOp::AddLane {
            id: None,
            label: "Shop".into(),
            before: None,
            group: None,
        }
    );
    assert_eq!(
        change(&[
            "add-lane",
            "a.board.json",
            "--label",
            "Shop",
            "--id",
            "shop",
            "--before",
            "depot",
        ]),
        WireBoardOp::AddLane {
            id: Some("shop".into()),
            label: "Shop".into(),
            before: Some("depot".into()),
            group: None,
        }
    );
    assert_usage_error(&["add-lane", "a.board.json"], Some("add-lane"));
    assert_usage_error(&["add-lane", "--label", "Shop"], Some("add-lane"));
    assert_usage_error(
        &["add-lane", "a.board.json", "--label", "Shop", "--last"],
        Some("add-lane"),
    );
}

#[test]
fn set_lane() {
    let set_lane = |label: Option<&str>, before: Option<Option<&str>>| WireBoardOp::SetLane {
        id: "shop".into(),
        label: label.map(Into::into),
        before: before.map(|before| before.map(Into::into)),
        group: None,
    };
    assert_eq!(
        change(&["set-lane", "a.board.json", "shop", "--label", "Store"]),
        set_lane(Some("Store"), None)
    );
    assert_eq!(
        change(&["set-lane", "a.board.json", "shop", "--before", "depot"]),
        set_lane(None, Some(Some("depot")))
    );
    assert_eq!(
        change(&["set-lane", "a.board.json", "shop", "--last"]),
        set_lane(None, Some(None))
    );
    assert_eq!(
        change(&[
            "set-lane",
            "a.board.json",
            "shop",
            "--label=Store",
            "--last"
        ]),
        set_lane(Some("Store"), Some(None))
    );
    assert_usage_error(&["set-lane", "a.board.json", "shop"], Some("set-lane"));
    assert_usage_error(&["set-lane", "a.board.json", "--last"], Some("set-lane"));
    assert_usage_error(
        &[
            "set-lane",
            "a.board.json",
            "shop",
            "--before",
            "depot",
            "--last",
        ],
        Some("set-lane"),
    );
}

#[test]
fn rm_lane() {
    assert_eq!(
        change(&["rm-lane", "a.board.json", "shop"]),
        WireBoardOp::RemoveLane { id: "shop".into() }
    );
    assert_usage_error(&["rm-lane", "a.board.json"], Some("rm-lane"));
    assert_usage_error(&["rm-lane", "a.board.json", "a", "b"], Some("rm-lane"));
}

#[test]
fn add_node() {
    assert_eq!(
        change(&["add-node", "a.board.json", "--label", "Order"]),
        WireBoardOp::AddNode {
            id: None,
            label: "Order".into(),
            note: None,
            lane: None,
            group: None,
        }
    );
    assert_eq!(
        change(&[
            "add-node",
            "a.board.json",
            "--label",
            "Order",
            "--id",
            "order",
            "--note",
            "-- a note --",
            "--lane",
            "shop",
        ]),
        WireBoardOp::AddNode {
            id: Some("order".into()),
            label: "Order".into(),
            note: Some("-- a note --".into()),
            lane: Some("shop".into()),
            group: None,
        }
    );
    assert_usage_error(&["add-node", "a.board.json"], Some("add-node"));
    assert_usage_error(&["add-node", "--label", "Order"], Some("add-node"));
    assert_usage_error(
        &["add-node", "a.board.json", "--label", "A", "--no-note"],
        Some("add-node"),
    );
    assert_usage_error(
        &["add-node", "a.board.json", "--label", "A", "--no-lane"],
        Some("add-node"),
    );
}

#[test]
fn set_node() {
    assert_eq!(
        change(&["set-node", "a.board.json", "order", "--label", "Order"]),
        WireBoardOp::SetNode {
            id: "order".into(),
            label: Some("Order".into()),
            note: None,
            lane: None,
            group: None,
        }
    );
    assert_eq!(
        change(&["set-node", "a.board.json", "order", "--note", "n"]),
        WireBoardOp::SetNode {
            id: "order".into(),
            label: None,
            note: Some(Some("n".into())),
            lane: None,
            group: None,
        }
    );
    assert_eq!(
        change(&["set-node", "a.board.json", "order", "--no-note"]),
        WireBoardOp::SetNode {
            id: "order".into(),
            label: None,
            note: Some(None),
            lane: None,
            group: None,
        }
    );
    assert_eq!(
        change(&["set-node", "a.board.json", "order", "--lane", "shop"]),
        WireBoardOp::SetNode {
            id: "order".into(),
            label: None,
            note: None,
            lane: Some(Some("shop".into())),
            group: None,
        }
    );
    assert_eq!(
        change(&["set-node", "a.board.json", "order", "--no-lane"]),
        WireBoardOp::SetNode {
            id: "order".into(),
            label: None,
            note: None,
            lane: Some(None),
            group: None,
        }
    );
    assert_usage_error(
        &[
            "set-node",
            "a.board.json",
            "order",
            "--lane",
            "shop",
            "--no-lane",
        ],
        Some("set-node"),
    );
    // No option at all.
    assert_usage_error(&["set-node", "a.board.json", "order"], Some("set-node"));
    // `--note` together with `--no-note`, in either order.
    assert_usage_error(
        &[
            "set-node",
            "a.board.json",
            "order",
            "--note",
            "n",
            "--no-note",
        ],
        Some("set-node"),
    );
    assert_usage_error(
        &[
            "set-node",
            "a.board.json",
            "order",
            "--no-note",
            "--note",
            "n",
        ],
        Some("set-node"),
    );
    assert_usage_error(
        &["set-node", "a.board.json", "--label", "L"],
        Some("set-node"),
    );
    assert_usage_error(
        &["set-node", "a.board.json", "order", "--no-note=x"],
        Some("set-node"),
    );
}

#[test]
fn rm_node() {
    assert_eq!(
        change(&["rm-node", "a.board.json", "order"]),
        WireBoardOp::RemoveNode { id: "order".into() }
    );
    assert_usage_error(&["rm-node", "a.board.json"], Some("rm-node"));
    assert_usage_error(&["rm-node", "a.board.json", "a", "b"], Some("rm-node"));
}

#[test]
fn add_edge() {
    assert_eq!(
        change(&["add-edge", "a.board.json", "--from", "a", "--to", "b"]),
        WireBoardOp::AddEdge {
            id: None,
            from: "a".into(),
            to: "b".into(),
            label: None,
        }
    );
    assert_eq!(
        change(&[
            "add-edge",
            "a.board.json",
            "--to",
            "b",
            "--from",
            "a",
            "--label",
            "places",
        ]),
        WireBoardOp::AddEdge {
            id: None,
            from: "a".into(),
            to: "b".into(),
            label: Some("places".into()),
        }
    );
    assert_eq!(
        change(&[
            "add-edge",
            "a.board.json",
            "--from",
            "a",
            "--to",
            "b",
            "--id",
            "e-k3x",
        ]),
        WireBoardOp::AddEdge {
            id: Some("e-k3x".into()),
            from: "a".into(),
            to: "b".into(),
            label: None,
        }
    );
    assert_usage_error(
        &["add-edge", "a.board.json", "--from", "a"],
        Some("add-edge"),
    );
    assert_usage_error(&["add-edge", "a.board.json", "--to", "b"], Some("add-edge"));
}

#[test]
fn set_edge() {
    let set_edge =
        |from: Option<&str>, to: Option<&str>, label: Option<Option<&str>>| WireBoardOp::SetEdge {
            id: "e-1".into(),
            from: from.map(Into::into),
            to: to.map(Into::into),
            label: label.map(|label| label.map(Into::into)),
        };
    assert_eq!(
        change(&["set-edge", "a.board.json", "e-1", "--label", "x"]),
        set_edge(None, None, Some(Some("x")))
    );
    assert_eq!(
        change(&["set-edge", "a.board.json", "e-1", "--no-label"]),
        set_edge(None, None, Some(None))
    );
    assert_eq!(
        change(&["set-edge", "a.board.json", "e-1", "--from", "a"]),
        set_edge(Some("a"), None, None)
    );
    assert_eq!(
        change(&["set-edge", "a.board.json", "e-1", "--to", "b"]),
        set_edge(None, Some("b"), None)
    );
    assert_eq!(
        change(&[
            "set-edge",
            "a.board.json",
            "e-1",
            "--from",
            "a",
            "--to",
            "b",
            "--no-label"
        ]),
        set_edge(Some("a"), Some("b"), Some(None))
    );
    assert_usage_error(&["set-edge", "a.board.json", "e-1"], Some("set-edge"));
    assert_usage_error(
        &[
            "set-edge",
            "a.board.json",
            "e-1",
            "--label",
            "x",
            "--no-label",
        ],
        Some("set-edge"),
    );
}

#[test]
fn rm_edge() {
    assert_eq!(
        change(&["rm-edge", "a.board.json", "e-1"]),
        WireBoardOp::RemoveEdge { id: "e-1".into() }
    );
    assert_usage_error(&["rm-edge", "a.board.json"], Some("rm-edge"));
}

#[test]
fn apply() {
    assert_eq!(
        parse(&["apply", "a.board.json"]).unwrap(),
        Command::Apply {
            board: "a.board.json".into(),
        }
    );
    assert_usage_error(&["apply"], Some("apply"));
    assert_usage_error(&["apply", "a.board.json", "--label", "x"], Some("apply"));
}

#[test]
fn a_double_dash_ends_the_options() {
    assert_eq!(
        change(&["rm-node", "a.board.json", "--", "-odd"]),
        WireBoardOp::RemoveNode { id: "-odd".into() }
    );
}

#[test]
fn no_command_takes_a_position() {
    for name in ["add-lane", "add-node", "set-node", "add-edge", "create"] {
        assert_usage_error(&[name, "a.board.json", "--x", "1"], Some(name));
    }
}

#[test]
fn comments_and_thread() {
    assert_eq!(
        parse(&["comments", "a.board.json"]).unwrap(),
        Command::Comments {
            board: "a.board.json".into(),
        }
    );
    assert_usage_error(&["comments"], Some("comments"));
    assert_eq!(
        parse(&["thread", "a.board.json", "t-1"]).unwrap(),
        Command::Thread {
            board: "a.board.json".into(),
            thread: "t-1".into(),
            all: false,
        }
    );
    assert_eq!(
        parse(&["thread", "a.board.json", "t-1", "--all"]).unwrap(),
        Command::Thread {
            board: "a.board.json".into(),
            thread: "t-1".into(),
            all: true,
        }
    );
    assert_usage_error(&["thread", "a.board.json"], Some("thread"));
}

#[test]
fn comment() {
    let comment = |target: &str, kind, body: &str| Command::Comment {
        board: "a.board.json".into(),
        target: target.into(),
        kind,
        body: body.into(),
    };
    assert_eq!(
        parse(&["comment", "a.board.json", "api", "--body", "why\nthis?"]).unwrap(),
        comment("api", None, "why\nthis?")
    );
    assert_eq!(
        parse(&["comment", "a.board.json", "x", "--edge", "--body=b"]).unwrap(),
        comment("x", Some(WireCommentTargetKind::Edge), "b")
    );
    assert_eq!(
        parse(&["comment", "a.board.json", "x", "--node", "--body", "b"]).unwrap(),
        comment("x", Some(WireCommentTargetKind::Node), "b")
    );
    assert_eq!(
        parse(&["comment", "a.board.json", "x", "--lane", "--body", "b"]).unwrap(),
        comment("x", Some(WireCommentTargetKind::Lane), "b")
    );
    assert_usage_error(&["comment", "a.board.json", "api"], Some("comment"));
    assert_usage_error(&["comment", "a.board.json", "--body", "b"], Some("comment"));
    assert_usage_error(
        &[
            "comment",
            "a.board.json",
            "x",
            "--node",
            "--edge",
            "--body",
            "b",
        ],
        Some("comment"),
    );
}

#[test]
fn reply() {
    assert_eq!(
        parse(&["reply", "a.board.json", "t-1", "--body", "yes"]).unwrap(),
        Command::Reply {
            board: "a.board.json".into(),
            thread: "t-1".into(),
            body: "yes".into(),
        }
    );
    assert_usage_error(&["reply", "a.board.json", "t-1"], Some("reply"));
    assert_usage_error(&["reply", "a.board.json", "--body", "yes"], Some("reply"));
}
