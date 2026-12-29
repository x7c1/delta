use std::collections::VecDeque;

use super::*;

/// Hands out the tokens it was given, in order.
struct ScriptedMint(VecDeque<&'static str>);

impl ScriptedMint {
    fn new(tokens: &[&'static str]) -> Self {
        Self(tokens.iter().copied().collect())
    }
}

impl IdMint for ScriptedMint {
    fn fresh_token(&mut self) -> String {
        self.0
            .pop_front()
            .expect("the test ran out of tokens")
            .to_owned()
    }
}

/// Hands out the same token forever.
struct StuckMint;

impl IdMint for StuckMint {
    fn fresh_token(&mut self) -> String {
        "same".to_owned()
    }
}

fn node(id: &str, label: &str) -> Node {
    Node {
        id: id.into(),
        label: label.to_owned(),
        note: None,
        lane: None,
        group: None,
    }
}

fn edge(id: &str, from: &str, to: &str) -> Edge {
    Edge {
        id: id.into(),
        from: from.into(),
        to: to.into(),
        label: None,
    }
}

/// Nodes `a`, `b`, `c`; edges `e-ab` (a → b), `e-bc` (b → c), `e-ca` (c → a).
fn sample() -> Board {
    Board {
        id: "b-1".into(),
        title: "Sample".to_owned(),
        groups: vec![],
        lanes: vec![],
        nodes: vec![node("a", "A"), node("b", "B"), node("c", "C")],
        edges: vec![
            edge("e-ab", "a", "b"),
            edge("e-bc", "b", "c"),
            edge("e-ca", "c", "a"),
        ],
    }
}

fn add_node(id: Option<&str>, label: &str) -> BoardOp {
    BoardOp::AddNode {
        id: id.map(NodeId::from),
        label: label.to_owned(),
        note: None,
        lane: None,
        group: None,
    }
}

fn add_edge(from: &str, to: &str, label: Option<&str>) -> BoardOp {
    BoardOp::AddEdge {
        id: None,
        from: from.into(),
        to: to.into(),
        label: label.map(str::to_owned),
    }
}

/// Applies `ops` to the sample, expects the batch to fail, checks the board is
/// unchanged, and returns the error of the failing operation with its index.
fn apply_failing(ops: &[BoardOp]) -> (usize, BoardError) {
    let board = sample();
    let before = board.clone();
    let err = board
        .apply(ops, &mut ScriptedMint::new(&["t1", "t2", "t3"]))
        .expect_err("the batch should fail");
    assert_eq!(board, before);
    match err {
        BoardError::InOperation { index, cause } => (index, *cause),
        other => panic!("expected InOperation, got {other:?}"),
    }
}

#[test]
fn the_sample_is_valid() {
    sample().validate().unwrap();
}

#[test]
fn new_makes_an_empty_board_and_checks_id_and_title() {
    let board = Board::new("b-1".into(), "Title".to_owned()).unwrap();
    assert!(board.nodes.is_empty() && board.edges.is_empty());
    let err = Board::new("B".into(), "Title".to_owned()).unwrap_err();
    assert!(
        matches!(err, BoardError::InvalidId { kind: IdKind::Board, ref id } if id == "B"),
        "{err:?}"
    );
    let err = Board::new("b".into(), "  ".to_owned()).unwrap_err();
    assert!(
        matches!(
            err,
            BoardError::EmptyText {
                field: TextField::Title
            }
        ),
        "{err:?}"
    );
}

#[test]
fn ids_follow_the_pattern_and_length() {
    let mut board = sample();
    for good in [
        "a",
        "0",
        "a-b",
        "n-9f",
        "a--",
        &"x".repeat(MAX_BOARD_ID_BYTES),
    ] {
        board.nodes[0].id = good.into();
        board.edges.clear();
        board.validate().unwrap_or_else(|e| panic!("{good:?}: {e}"));
    }
    for bad in [
        "",
        "-a",
        "A",
        "a_b",
        "a b",
        "é",
        &"x".repeat(MAX_BOARD_ID_BYTES + 1),
    ] {
        board.nodes[0].id = bad.into();
        let err = board.validate().unwrap_err();
        assert!(
            matches!(err, BoardError::InvalidId { kind: IdKind::Node, ref id } if id == bad),
            "{bad:?}: {err:?}"
        );
    }
}

#[test]
fn validate_reports_each_broken_rule() {
    let mut board = sample();
    board.nodes.push(node("a", "Again"));
    let err = board.validate().unwrap_err();
    assert!(
        matches!(err, BoardError::DuplicateNode { ref id } if id.as_str() == "a"),
        "{err:?}"
    );

    let mut board = sample();
    board.edges.push(edge("e-ab", "b", "a"));
    let err = board.validate().unwrap_err();
    assert!(
        matches!(err, BoardError::DuplicateEdge { ref id } if id.as_str() == "e-ab"),
        "{err:?}"
    );

    let mut board = sample();
    board.edges.push(edge("e-x", "a", "zz"));
    let err = board.validate().unwrap_err();
    assert!(
        matches!(
            err,
            BoardError::DanglingEdge { ref edge, ref node }
                if edge.as_str() == "e-x" && node.as_str() == "zz"
        ),
        "{err:?}"
    );

    let mut board = sample();
    board.edges[1].label = Some("one\ntwo".to_owned());
    let err = board.validate().unwrap_err();
    assert!(
        matches!(
            err,
            BoardError::LineBreak { field: TextField::EdgeLabel(ref id) } if id.as_str() == "e-bc"
        ),
        "{err:?}"
    );

    let mut board = sample();
    board.title = "a\u{2028}b".to_owned();
    let err = board.validate().unwrap_err();
    assert!(
        matches!(
            err,
            BoardError::LineBreak {
                field: TextField::Title
            }
        ),
        "{err:?}"
    );
}

#[test]
fn self_loops_parallel_edges_and_multi_line_notes_are_valid() {
    let mut board = sample();
    board.edges.push(edge("e-aa", "a", "a"));
    board.edges.push(edge("e-ab2", "a", "b"));
    board.nodes[0].note = Some("line one\nline two".to_owned());
    board.nodes[1].label = "  padded  ".to_owned();
    board.validate().unwrap();
}

#[test]
fn add_node_with_a_given_id() {
    let (board, applied) = sample()
        .apply(
            &[BoardOp::AddNode {
                id: Some("d".into()),
                label: "D".to_owned(),
                note: Some("about d".to_owned()),
                lane: None,
                group: None,
            }],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(applied, vec![Applied::NodeAdded { id: "d".into() }]);
    assert_eq!(
        board.nodes.last(),
        Some(&Node {
            id: "d".into(),
            label: "D".to_owned(),
            note: Some("about d".to_owned()),
            lane: None,
            group: None,
        })
    );
    board.validate().unwrap();
}

#[test]
fn add_node_without_an_id_mints_one() {
    let (board, applied) = sample()
        .apply(&[add_node(None, "New")], &mut ScriptedMint::new(&["k3x"]))
        .unwrap();
    assert_eq!(applied, vec![Applied::NodeAdded { id: "n-k3x".into() }]);
    assert_eq!(board.nodes.last().unwrap().id, NodeId::from("n-k3x"));
}

#[test]
fn a_minted_id_that_is_taken_is_retried() {
    let mut board = sample();
    board.nodes.push(node("n-taken", "Taken"));
    let (board, applied) = board
        .apply(
            &[add_node(None, "New")],
            &mut ScriptedMint::new(&["taken", "free"]),
        )
        .unwrap();
    assert_eq!(
        applied,
        vec![Applied::NodeAdded {
            id: "n-free".into()
        }]
    );
    assert_eq!(board.nodes.len(), 5);

    let mut board = sample();
    board.edges.push(edge("e-taken", "a", "a"));
    let (_, applied) = board
        .apply(
            &[add_edge("a", "b", None)],
            &mut ScriptedMint::new(&["taken", "free"]),
        )
        .unwrap();
    assert_eq!(
        applied,
        vec![Applied::EdgeAdded {
            id: "e-free".into()
        }]
    );
}

#[test]
fn a_mint_that_keeps_colliding_gives_up() {
    let mut board = sample();
    board.nodes.push(node("n-same", "Same"));
    let err = board
        .apply(&[add_node(None, "New")], &mut StuckMint)
        .unwrap_err();
    assert!(matches!(
        err,
        BoardError::InOperation { index: 0, ref cause }
            if matches!(**cause, BoardError::MintExhausted { kind: IdKind::Node, .. })
    ));
}

#[test]
fn a_mint_returning_an_unusable_token_is_an_error() {
    let (index, cause) = {
        let board = sample();
        let err = board
            .apply(&[add_node(None, "New")], &mut ScriptedMint::new(&["Upper"]))
            .unwrap_err();
        match err {
            BoardError::InOperation { index, cause } => (index, *cause),
            other => panic!("{other:?}"),
        }
    };
    assert_eq!(index, 0);
    assert!(
        matches!(cause, BoardError::InvalidId { kind: IdKind::Node, ref id } if id == "n-Upper"),
        "{cause:?}"
    );
}

#[test]
fn set_node_changes_label_and_note() {
    let ops = [
        BoardOp::SetNode {
            id: "a".into(),
            label: Some("Alpha".to_owned()),
            note: Some(Some("first".to_owned())),
            lane: None,
            group: None,
        },
        BoardOp::SetNode {
            id: "b".into(),
            label: None,
            note: Some(Some("second".to_owned())),
            lane: None,
            group: None,
        },
    ];
    let (board, applied) = sample().apply(&ops, &mut ScriptedMint::new(&[])).unwrap();
    assert_eq!(
        applied,
        vec![
            Applied::NodeSet { id: "a".into() },
            Applied::NodeSet { id: "b".into() }
        ]
    );
    assert_eq!(board.nodes[0].label, "Alpha");
    assert_eq!(board.nodes[0].note.as_deref(), Some("first"));
    assert_eq!(board.nodes[1].label, "B");
    assert_eq!(board.nodes[1].note.as_deref(), Some("second"));

    let (board, _) = board
        .apply(
            &[BoardOp::SetNode {
                id: "a".into(),
                label: None,
                note: Some(None),
                lane: None,
                group: None,
            }],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(board.nodes[0].label, "Alpha");
    assert_eq!(board.nodes[0].note, None);
}

#[test]
fn set_board_changes_the_title_and_keeps_the_id_nodes_and_edges() {
    let before = sample();
    let (board, applied) = before
        .apply(
            &[BoardOp::SetBoard {
                title: "Renamed".to_owned(),
            }],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(applied, vec![Applied::BoardSet { id: "b-1".into() }]);
    assert_eq!(board.title, "Renamed");
    assert_eq!(board.id, before.id);
    assert_eq!(board.nodes, before.nodes);
    assert_eq!(board.edges, before.edges);
    board.validate().unwrap();
}

#[test]
fn an_empty_or_multi_line_title_fails() {
    for (title, line_break) in [("", false), ("   ", false), ("one\ntwo", true)] {
        let (index, cause) = apply_failing(&[
            add_node(Some("d"), "D"),
            BoardOp::SetBoard {
                title: title.to_owned(),
            },
        ]);
        assert_eq!(index, 1, "{title:?}");
        match cause {
            BoardError::EmptyText {
                field: TextField::Title,
            } if !line_break => {}
            BoardError::LineBreak {
                field: TextField::Title,
            } if line_break => {}
            other => panic!("{title:?}: unexpected {other:?}"),
        }
    }
}

#[test]
fn remove_node_removes_its_edges_and_reports_them() {
    let (board, applied) = sample()
        .apply(
            &[BoardOp::RemoveNode { id: "a".into() }],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(
        applied,
        vec![Applied::NodeRemoved {
            id: "a".into(),
            edges: vec!["e-ab".into(), "e-ca".into()],
        }]
    );
    assert_eq!(board.nodes, vec![node("b", "B"), node("c", "C")]);
    assert_eq!(board.edges, vec![edge("e-bc", "b", "c")]);
    board.validate().unwrap();
}

#[test]
fn add_edge_appends_with_a_minted_id() {
    let (board, applied) = sample()
        .apply(
            &[add_edge("b", "b", Some("loops"))],
            &mut ScriptedMint::new(&["7c21"]),
        )
        .unwrap();
    assert_eq!(
        applied,
        vec![Applied::EdgeAdded {
            id: "e-7c21".into()
        }]
    );
    assert_eq!(
        board.edges.last(),
        Some(&Edge {
            id: "e-7c21".into(),
            from: "b".into(),
            to: "b".into(),
            label: Some("loops".to_owned()),
        })
    );
}

#[test]
fn add_edge_with_a_given_id_keeps_it() {
    let (board, applied) = sample()
        .apply(
            &[BoardOp::AddEdge {
                id: Some("e-back".into()),
                from: "a".into(),
                to: "c".into(),
                label: None,
            }],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(
        applied,
        vec![Applied::EdgeAdded {
            id: "e-back".into()
        }]
    );
    assert_eq!(board.edges.last(), Some(&edge("e-back", "a", "c")));
    board.validate().unwrap();
}

#[test]
fn a_duplicate_given_edge_id_fails() {
    let (index, cause) = apply_failing(&[BoardOp::AddEdge {
        id: Some("e-ab".into()),
        from: "b".into(),
        to: "a".into(),
        label: None,
    }]);
    assert_eq!(index, 0);
    assert!(
        matches!(cause, BoardError::DuplicateEdge { ref id } if id.as_str() == "e-ab"),
        "{cause:?}"
    );
}

#[test]
fn an_invalid_given_edge_id_fails() {
    let (index, cause) = apply_failing(&[BoardOp::AddEdge {
        id: Some("Bad Edge".into()),
        from: "a".into(),
        to: "b".into(),
        label: None,
    }]);
    assert_eq!(index, 0);
    assert!(
        matches!(cause, BoardError::InvalidId { kind: IdKind::Edge, ref id } if id == "Bad Edge"),
        "{cause:?}"
    );
}

#[test]
fn set_edge_replaces_or_clears_the_label() {
    let (board, applied) = sample()
        .apply(
            &[set_edge_label("e-ab", Some("calls"))],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(applied, vec![Applied::EdgeSet { id: "e-ab".into() }]);
    assert_eq!(board.edges[0].label.as_deref(), Some("calls"));

    let (board, _) = board
        .apply(&[set_edge_label("e-ab", None)], &mut ScriptedMint::new(&[]))
        .unwrap();
    assert_eq!(board.edges[0].label, None);
}

fn set_edge_label(id: &str, label: Option<&str>) -> BoardOp {
    BoardOp::SetEdge {
        id: id.into(),
        from: None,
        to: None,
        label: Some(label.map(str::to_owned)),
    }
}

fn move_edge(id: &str, from: Option<&str>, to: Option<&str>) -> BoardOp {
    BoardOp::SetEdge {
        id: id.into(),
        from: from.map(NodeId::from),
        to: to.map(NodeId::from),
        label: None,
    }
}

/// [`sample`] with `e-ab` labelled "reads".
fn sample_with_a_labelled_edge() -> Board {
    let mut board = sample();
    board.edges[0].label = Some("reads".to_owned());
    board
}

#[test]
fn set_edge_moves_either_end_or_both_keeping_the_id_and_label() {
    let cases = [
        (move_edge("e-ab", Some("c"), None), ("c", "b")),
        (move_edge("e-ab", None, Some("c")), ("a", "c")),
        (move_edge("e-ab", Some("b"), Some("c")), ("b", "c")),
    ];
    for (op, (from, to)) in cases {
        let (board, applied) = sample_with_a_labelled_edge()
            .apply(&[op], &mut ScriptedMint::new(&[]))
            .unwrap();
        assert_eq!(applied, vec![Applied::EdgeSet { id: "e-ab".into() }]);
        assert_eq!(
            board.edges[0],
            Edge {
                id: "e-ab".into(),
                from: from.into(),
                to: to.into(),
                label: Some("reads".to_owned()),
            }
        );
        assert_eq!(board.edges[1..], sample().edges[1..]);
    }
}

#[test]
fn set_edge_with_only_a_label_leaves_the_ends() {
    let (board, _) = sample()
        .apply(
            &[set_edge_label("e-ab", Some("calls"))],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(board.edges[0].from.as_str(), "a");
    assert_eq!(board.edges[0].to.as_str(), "b");
}

#[test]
fn set_edge_with_nothing_to_set_leaves_the_edge() {
    let (board, applied) = sample_with_a_labelled_edge()
        .apply(
            &[move_edge("e-ab", None, None)],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(applied, vec![Applied::EdgeSet { id: "e-ab".into() }]);
    assert_eq!(board, sample_with_a_labelled_edge());
}

#[test]
fn set_edge_moving_an_end_to_a_missing_node_fails() {
    let (_, cause) = apply_failing(&[move_edge("e-ab", Some("zz"), None)]);
    assert_unknown_node(&cause, "zz");
    let (_, cause) = apply_failing(&[move_edge("e-ab", None, Some("zz"))]);
    assert_unknown_node(&cause, "zz");
}

#[test]
fn set_edge_can_move_an_end_to_a_node_added_earlier_in_the_batch() {
    let (board, _) = sample()
        .apply(
            &[add_node(Some("d"), "D"), move_edge("e-ab", None, Some("d"))],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(board.edges[0].to.as_str(), "d");
}

#[test]
fn remove_edge_removes_only_that_edge() {
    let (board, applied) = sample()
        .apply(
            &[BoardOp::RemoveEdge { id: "e-bc".into() }],
            &mut ScriptedMint::new(&[]),
        )
        .unwrap();
    assert_eq!(applied, vec![Applied::EdgeRemoved { id: "e-bc".into() }]);
    assert_eq!(
        board.edges,
        vec![edge("e-ab", "a", "b"), edge("e-ca", "c", "a")]
    );
    assert_eq!(board.nodes.len(), 3);
}

#[test]
fn one_batch_draws_two_nodes_and_an_edge_between_them() {
    let ops = [
        add_node(Some("customer"), "顧客"),
        add_node(Some("order"), "注文"),
        add_edge("customer", "order", Some("確定する")),
    ];
    let empty = Board::new("b-1".into(), "Shop".to_owned()).unwrap();
    let (board, applied) = empty.apply(&ops, &mut ScriptedMint::new(&["1"])).unwrap();
    assert_eq!(
        applied,
        vec![
            Applied::NodeAdded {
                id: "customer".into()
            },
            Applied::NodeAdded { id: "order".into() },
            Applied::EdgeAdded { id: "e-1".into() },
        ]
    );
    assert_eq!(board.edges[0].from, NodeId::from("customer"));
    assert_eq!(board.edges[0].to, NodeId::from("order"));
    board.validate().unwrap();
}

#[test]
fn an_invalid_given_id_fails() {
    let (index, cause) = apply_failing(&[add_node(Some("Bad Id"), "X")]);
    assert_eq!(index, 0);
    assert!(
        matches!(cause, BoardError::InvalidId { kind: IdKind::Node, ref id } if id == "Bad Id"),
        "{cause:?}"
    );
}

#[test]
fn a_duplicate_given_node_id_fails() {
    let (_, cause) = apply_failing(&[add_node(Some("b"), "Another B")]);
    assert!(
        matches!(cause, BoardError::DuplicateNode { ref id } if id.as_str() == "b"),
        "{cause:?}"
    );
}

#[test]
fn empty_or_multi_line_labels_fail() {
    let (_, cause) = apply_failing(&[add_node(Some("d"), " \t ")]);
    assert!(
        matches!(
            cause,
            BoardError::EmptyText { field: TextField::NodeLabel(ref id) } if id.as_str() == "d"
        ),
        "{cause:?}"
    );

    let (_, cause) = apply_failing(&[BoardOp::SetNode {
        id: "a".into(),
        label: Some("two\r\nlines".to_owned()),
        note: None,
        lane: None,
        group: None,
    }]);
    assert!(
        matches!(
            cause,
            BoardError::LineBreak { field: TextField::NodeLabel(ref id) } if id.as_str() == "a"
        ),
        "{cause:?}"
    );

    let (_, cause) = apply_failing(&[add_edge("a", "b", Some(""))]);
    assert!(
        matches!(
            cause,
            BoardError::EmptyText { field: TextField::EdgeLabel(ref id) } if id.as_str() == "e-t1"
        ),
        "{cause:?}"
    );

    let (_, cause) = apply_failing(&[set_edge_label("e-ab", Some("a\nb"))]);
    assert!(
        matches!(
            cause,
            BoardError::LineBreak { field: TextField::EdgeLabel(ref id) } if id.as_str() == "e-ab"
        ),
        "{cause:?}"
    );
}

fn assert_unknown_node(cause: &BoardError, expected: &str) {
    assert!(
        matches!(cause, BoardError::UnknownNode { id } if id.as_str() == expected),
        "{cause:?}"
    );
}

fn assert_unknown_edge(cause: &BoardError, expected: &str) {
    assert!(
        matches!(cause, BoardError::UnknownEdge { id } if id.as_str() == expected),
        "{cause:?}"
    );
}

#[test]
fn an_edge_naming_a_missing_node_fails() {
    let (_, cause) = apply_failing(&[add_edge("a", "zz", None)]);
    assert_unknown_node(&cause, "zz");
    let (_, cause) = apply_failing(&[add_edge("zz", "a", None)]);
    assert_unknown_node(&cause, "zz");
}

#[test]
fn operations_on_a_missing_id_fail() {
    let (_, cause) = apply_failing(&[BoardOp::SetNode {
        id: "zz".into(),
        label: Some("Z".to_owned()),
        note: None,
        lane: None,
        group: None,
    }]);
    assert_unknown_node(&cause, "zz");

    let (_, cause) = apply_failing(&[BoardOp::RemoveNode { id: "zz".into() }]);
    assert_unknown_node(&cause, "zz");

    let (_, cause) = apply_failing(&[set_edge_label("e-zz", None)]);
    assert_unknown_edge(&cause, "e-zz");

    let (_, cause) = apply_failing(&[BoardOp::RemoveEdge { id: "e-zz".into() }]);
    assert_unknown_edge(&cause, "e-zz");
}

#[test]
fn a_batch_failing_at_its_third_operation_changes_nothing() {
    let (index, cause) = apply_failing(&[
        add_node(Some("d"), "D"),
        BoardOp::RemoveEdge { id: "e-ab".into() },
        add_edge("d", "missing", None),
    ]);
    assert_eq!(index, 2);
    assert_unknown_node(&cause, "missing");
}

#[test]
fn a_later_operation_sees_an_earlier_removal() {
    let (index, cause) = apply_failing(&[
        BoardOp::RemoveNode { id: "a".into() },
        set_edge_label("e-ab", None),
    ]);
    assert_eq!(index, 1);
    assert_unknown_edge(&cause, "e-ab");
}

#[test]
fn errors_read_as_sentences() {
    let err = BoardError::InOperation {
        index: 2,
        cause: Box::new(BoardError::UnknownNode { id: "zz".into() }),
    };
    assert_eq!(err.to_string(), "operation 2: no node has id \"zz\"");
    assert!(std::error::Error::source(&err).is_some());
}
