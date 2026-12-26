//! `render` and `parse`: the board file's text.

use board_file::{parse, render, ParseError};
use delta_model::{Board, BoardError, Edge, Group, GroupMember, Lane, Node};

const EXAMPLE: &str = r#"{
  "delta-board": 1,
  "id": "b-3f9a1c",
  "title": "オンライン書店の注文",
  "nodes": [
    {"id": "customer", "label": "顧客", "note": "書店で買い物をする人"},
    {"id": "order", "label": "注文"}
  ],
  "edges": [
    {"id": "e-7c21", "from": "customer", "to": "order", "label": "確定する"}
  ]
}
"#;

fn example() -> Board {
    Board {
        id: "b-3f9a1c".into(),
        title: "オンライン書店の注文".to_owned(),
        groups: vec![],
        lanes: vec![],
        nodes: vec![
            Node {
                id: "customer".into(),
                label: "顧客".to_owned(),
                note: Some("書店で買い物をする人".to_owned()),
                lane: None,
                group: None,
            },
            Node {
                id: "order".into(),
                label: "注文".to_owned(),
                note: None,
                lane: None,
                group: None,
            },
        ],
        edges: vec![Edge {
            id: "e-7c21".into(),
            from: "customer".into(),
            to: "order".into(),
            label: Some("確定する".to_owned()),
        }],
    }
}

#[test]
fn render_writes_the_example_byte_for_byte() {
    assert_eq!(render(&example()), EXAMPLE);
}

#[test]
fn an_empty_board_renders_empty_lists() {
    let board = Board::new("b-1".into(), "Empty".to_owned()).unwrap();
    assert_eq!(
        render(&board),
        "{\n  \"delta-board\": 1,\n  \"id\": \"b-1\",\n  \"title\": \"Empty\",\n  \"nodes\": [],\n  \"edges\": []\n}\n"
    );
    assert_eq!(parse(&render(&board)).unwrap(), board);
}

#[test]
fn parse_reads_the_example() {
    assert_eq!(parse(EXAMPLE).unwrap(), example());
}

#[test]
fn parse_of_render_returns_the_board() {
    let mut board = example();
    board.nodes.push(Node {
        id: "n-x1".into(),
        label: "  \"quoted\" \\ label  ".to_owned(),
        note: Some("line one\nline two\n\ttabbed — 日本語\r\n".to_owned()),
        lane: None,
        group: None,
    });
    board.edges.push(Edge {
        id: "e-unlabelled".into(),
        from: "order".into(),
        to: "n-x1".into(),
        label: None,
    });
    board.edges.push(Edge {
        id: "e-self".into(),
        from: "n-x1".into(),
        to: "n-x1".into(),
        label: Some("自分へ 🔁".to_owned()),
    });
    let text = render(&board);
    assert_eq!(parse(&text).unwrap(), board);
    // One node or edge per line, even with a multi-line note.
    assert_eq!(text.lines().count(), 15);
}

#[test]
fn a_board_with_lanes_renders_one_lane_per_line_and_parses_back() {
    let lane = |id: &str, label: &str| Lane {
        id: id.into(),
        label: label.to_owned(),
        group: None,
    };
    let mut board = example();
    board.lanes = vec![lane("shop", "店頭"), lane("l-52b0", "倉庫")];
    board.nodes[0].lane = Some("l-52b0".into());
    board.nodes[1].lane = Some("shop".into());
    let expected = EXAMPLE
        .replace(
            "  \"nodes\": [",
            r#"  "lanes": [
    {"id": "shop", "label": "店頭"},
    {"id": "l-52b0", "label": "倉庫"}
  ],
  "nodes": ["#,
        )
        .replace(
            "買い物をする人\"}",
            "買い物をする人\", \"lane\": \"l-52b0\"}",
        )
        .replace("\"注文\"}", "\"注文\", \"lane\": \"shop\"}");
    assert_eq!(render(&board), expected);
    assert_eq!(parse(&expected).unwrap(), board);
}

#[test]
fn a_board_with_groups_renders_one_group_per_line_and_parses_back() {
    let group = |id: &str, label: &str, outer: Option<&str>| Group {
        id: id.into(),
        label: label.to_owned(),
        group: outer.map(Into::into),
    };
    let lane = |id: &str, label: &str, group: Option<&str>| Lane {
        id: id.into(),
        label: label.to_owned(),
        group: group.map(Into::into),
    };
    let mut board = example();
    // The inner group comes before the one it is in.
    board.groups = vec![
        group("store", "書店", Some("mall")),
        group("mall", "街", None),
    ];
    board.lanes = vec![
        lane("shop", "店頭", Some("store")),
        lane("l-52b0", "倉庫", None),
    ];
    board.nodes[0].group = Some("mall".into());
    board.nodes[1].lane = Some("shop".into());
    let expected = EXAMPLE
        .replace(
            "  \"nodes\": [",
            r#"  "groups": [
    {"id": "store", "label": "書店", "group": "mall"},
    {"id": "mall", "label": "街"}
  ],
  "lanes": [
    {"id": "shop", "label": "店頭", "group": "store"},
    {"id": "l-52b0", "label": "倉庫"}
  ],
  "nodes": ["#,
        )
        .replace(
            "買い物をする人\"}",
            "買い物をする人\", \"group\": \"mall\"}",
        )
        .replace("\"注文\"}", "\"注文\", \"lane\": \"shop\"}");
    assert_eq!(render(&board), expected);
    assert_eq!(parse(&expected).unwrap(), board);
}

#[test]
fn an_empty_list_of_groups_reads_as_no_groups() {
    let text = EXAMPLE.replace("  \"nodes\": [", "  \"groups\": [],\n  \"nodes\": [");
    assert_eq!(parse(&text).unwrap(), example());
}

#[test]
fn an_empty_list_of_lanes_reads_as_no_lanes() {
    let text = EXAMPLE.replace("  \"nodes\": [", "  \"lanes\": [],\n  \"nodes\": [");
    assert_eq!(parse(&text).unwrap(), example());
}

#[test]
fn parse_accepts_any_json_layout() {
    let one_line: String = EXAMPLE.lines().map(str::trim).collect();
    assert!(!one_line.contains('\n'));
    assert_eq!(parse(&one_line).unwrap(), example());
}

#[test]
fn parse_treats_a_null_note_or_label_as_absent() {
    let text = r#"{"delta-board": 1, "id": "b", "title": "T",
        "nodes": [{"id": "a", "label": "A", "note": null}],
        "edges": [{"id": "e", "from": "a", "to": "a", "label": null}]}"#;
    let board = parse(text).unwrap();
    assert_eq!(board.nodes[0].note, None);
    assert_eq!(board.edges[0].label, None);
}

#[test]
fn invalid_json_is_its_own_error() {
    let err = parse(&EXAMPLE[..EXAMPLE.len() - 3]).unwrap_err();
    assert!(matches!(err, ParseError::InvalidJson(_)), "{err:?}");
}

#[test]
fn a_non_object_is_refused() {
    let err = parse("[1, 2]").unwrap_err();
    assert!(matches!(err, ParseError::NotAnObject), "{err:?}");
}

#[test]
fn a_missing_version_is_its_own_error() {
    let text = EXAMPLE.replace("  \"delta-board\": 1,\n", "");
    let err = parse(&text).unwrap_err();
    assert!(matches!(err, ParseError::MissingVersion), "{err:?}");
}

#[test]
fn another_version_is_reported_with_the_version_found() {
    // A later version may add keys; the version is checked before them.
    let text = EXAMPLE
        .replace("\"delta-board\": 1", "\"delta-board\": 2")
        .replace("\"title\"", "\"layout\": {}, \"title\"");
    match parse(&text).unwrap_err() {
        ParseError::UnsupportedVersion { found } => assert_eq!(found, serde_json::json!(2)),
        other => panic!("{other:?}"),
    }

    let text = EXAMPLE.replace("\"delta-board\": 1", "\"delta-board\": \"1\"");
    match parse(&text).unwrap_err() {
        ParseError::UnsupportedVersion { found } => assert_eq!(found, serde_json::json!("1")),
        other => panic!("{other:?}"),
    }
}

#[test]
fn an_unknown_key_is_refused_with_where_it_is() {
    let cases = [
        (
            EXAMPLE.replace("\"title\"", "\"color\": \"red\", \"title\""),
            "board",
            "color",
        ),
        (
            EXAMPLE.replace("\"label\": \"注文\"", "\"label\": \"注文\", \"x\": 10"),
            "nodes[1]",
            "x",
        ),
        (
            EXAMPLE.replace("\"to\": \"order\"", "\"to\": \"order\", \"weight\": 2"),
            "edges[0]",
            "weight",
        ),
        (
            EXAMPLE.replace(
                "\"nodes\": [",
                "\"lanes\": [{\"id\": \"l\", \"label\": \"L\", \"width\": 3}], \"nodes\": [",
            ),
            "lanes[0]",
            "width",
        ),
        (
            EXAMPLE.replace(
                "\"nodes\": [",
                "\"groups\": [{\"id\": \"g\", \"label\": \"G\", \"nodes\": []}], \"nodes\": [",
            ),
            "groups[0]",
            "nodes",
        ),
    ];
    for (text, expected_location, expected_key) in cases {
        match parse(&text).unwrap_err() {
            ParseError::UnknownKey { location, key } => {
                assert_eq!(
                    (location.as_str(), key.as_str()),
                    (expected_location, expected_key)
                );
            }
            other => panic!("{other:?}"),
        }
    }
}

#[test]
fn a_missing_key_a_repeated_key_or_a_wrong_type_is_malformed() {
    for text in [
        EXAMPLE.replace("  \"title\": \"オンライン書店の注文\",\n", ""),
        EXAMPLE.replace(
            "\"id\": \"b-3f9a1c\",",
            "\"id\": \"b-3f9a1c\", \"id\": \"b-2\",",
        ),
        EXAMPLE.replace("\"label\": \"注文\"", "\"label\": 7"),
        EXAMPLE.replace("\"edges\": [", "\"edges\": [3, "),
    ] {
        let err = parse(&text).unwrap_err();
        assert!(matches!(err, ParseError::Malformed(_)), "{text}: {err:?}");
    }
}

#[test]
fn a_board_breaking_a_model_rule_is_invalid() {
    let text = EXAMPLE.replace("\"to\": \"order\"", "\"to\": \"payment\"");
    match parse(&text).unwrap_err() {
        ParseError::InvalidBoard(BoardError::DanglingEdge { edge, node }) => {
            assert_eq!((edge.as_str(), node.as_str()), ("e-7c21", "payment"));
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_node_naming_a_missing_lane_is_invalid() {
    let text = EXAMPLE.replace("\"注文\"}", "\"注文\", \"lane\": \"shop\"}");
    match parse(&text).unwrap_err() {
        ParseError::InvalidBoard(BoardError::DanglingLane { node, lane }) => {
            assert_eq!((node.as_str(), lane.as_str()), ("order", "shop"));
        }
        other => panic!("{other:?}"),
    }
}

/// Why a file whose groups, lanes and nodes are these is refused.
fn refused(groups: &str, lanes: &str, node: &str) -> BoardError {
    let text = format!(
        r#"{{"delta-board": 1, "id": "b", "title": "T", "groups": [{groups}],
            "lanes": [{lanes}], "nodes": [{{"id": "a", "label": "A"{node}}}], "edges": []}}"#
    );
    match parse(&text).unwrap_err() {
        ParseError::InvalidBoard(err) => err,
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_file_breaking_a_rule_about_groups_is_invalid() {
    const VPC: &str = r#"{"id": "vpc", "label": "VPC"}"#;
    const LANE: &str = r#"{"id": "l", "label": "L"}"#;

    let err = refused(&format!("{VPC}, {VPC}"), "", "");
    assert!(matches!(err, BoardError::DuplicateGroup { .. }), "{err:?}");
    let err = refused(
        r#"{"id": "x", "label": "X", "group": "y"}, {"id": "y", "label": "Y", "group": "x"}"#,
        "",
        "",
    );
    assert!(matches!(err, BoardError::GroupCycle { .. }), "{err:?}");
    let err = refused(VPC, LANE, r#", "lane": "l", "group": "vpc""#);
    assert!(matches!(err, BoardError::TwoContainers { .. }), "{err:?}");

    for (groups, lanes, node, expected) in [
        (
            r#"{"id": "x", "label": "X", "group": "zz"}"#,
            "",
            "",
            GroupMember::Group("x".into()),
        ),
        (
            VPC,
            r#"{"id": "l", "label": "L", "group": "zz"}"#,
            "",
            GroupMember::Lane("l".into()),
        ),
        (VPC, "", r#", "group": "zz""#, GroupMember::Node("a".into())),
    ] {
        let err = refused(groups, lanes, node);
        assert!(
            matches!(err, BoardError::DanglingGroup { ref member, .. } if *member == expected),
            "{err:?}"
        );
    }
}
