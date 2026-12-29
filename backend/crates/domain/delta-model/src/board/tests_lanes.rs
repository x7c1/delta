//! The lanes of a board: the operations on them, which lane a node is in, and
//! the rules both obey.

use super::testing::CountingMint;
use super::*;

/// Lanes `shop` (Shop), `depot` (Depot), `road` (Road), left to right; nodes
/// `pick` and `pack` in `shop`, `ship` in `road`, `idea` in none.
fn sample() -> Board {
    let lane = |id: &str, label: &str| Lane {
        id: id.into(),
        label: label.to_owned(),
        group: None,
    };
    let node = |id: &str, label: &str, lane: Option<&str>| Node {
        id: id.into(),
        label: label.to_owned(),
        note: None,
        lane: lane.map(LaneId::from),
        group: None,
    };
    Board {
        id: "b-1".into(),
        title: "Orders".to_owned(),
        lanes: vec![
            lane("shop", "Shop"),
            lane("depot", "Depot"),
            lane("road", "Road"),
        ],
        nodes: vec![
            node("pick", "Pick", Some("shop")),
            node("ship", "Ship", Some("road")),
            node("pack", "Pack", Some("shop")),
            node("idea", "Idea", None),
        ],
        edges: vec![Edge {
            id: "e-1".into(),
            from: "pick".into(),
            to: "pack".into(),
            label: None,
        }],
        groups: vec![],
    }
}

fn add_lane(id: Option<&str>, label: &str, before: Option<&str>) -> BoardOp {
    BoardOp::AddLane {
        id: id.map(LaneId::from),
        label: label.to_owned(),
        before: before.map(LaneId::from),
        group: None,
    }
}

fn set_lane(id: &str, label: Option<&str>, before: Option<Option<&str>>) -> BoardOp {
    BoardOp::SetLane {
        id: id.into(),
        label: label.map(str::to_owned),
        before: before.map(|before| before.map(LaneId::from)),
        group: None,
    }
}

fn remove_lane(id: &str) -> BoardOp {
    BoardOp::RemoveLane { id: id.into() }
}

fn add_node_in(id: &str, lane: &str) -> BoardOp {
    BoardOp::AddNode {
        id: Some(id.into()),
        label: id.to_uppercase(),
        note: None,
        lane: Some(lane.into()),
        group: None,
    }
}

fn move_node(id: &str, lane: Option<&str>) -> BoardOp {
    BoardOp::SetNode {
        id: id.into(),
        label: None,
        note: None,
        lane: Some(lane.map(LaneId::from)),
        group: None,
    }
}

/// Applies `ops` to the sample; the result must be a valid board.
fn apply(ops: &[BoardOp]) -> (Board, Vec<Applied>, Vec<OpDescription>) {
    let answer = sample().apply_described(ops, &mut CountingMint(0)).unwrap();
    answer.0.validate().unwrap();
    answer
}

/// Why the one operation `op` is refused on the sample.
fn refusal(op: BoardOp) -> BoardError {
    match sample().apply(&[op], &mut CountingMint(0)).unwrap_err() {
        BoardError::InOperation { index: 0, cause } => *cause,
        other => panic!("expected InOperation, got {other:?}"),
    }
}

fn lane_ids(board: &Board) -> Vec<&str> {
    board.lanes.iter().map(|lane| lane.id.as_str()).collect()
}

fn lane_of<'a>(board: &'a Board, node: &str) -> Option<&'a str> {
    let node = board.node(&node.into()).expect("the node is on the board");
    node.lane.as_ref().map(LaneId::as_str)
}

fn mention(id: &str, label: &str) -> LaneMention {
    LaneMention {
        id: id.into(),
        label: label.to_owned(),
    }
}

fn node_mention(id: &str, label: &str) -> NodeMention {
    NodeMention {
        id: id.into(),
        label: label.to_owned(),
    }
}

fn assert_unknown_lane(err: &BoardError) {
    assert!(
        matches!(err, BoardError::UnknownLane { id } if id.as_str() == "zz"),
        "{err:?}"
    );
}

#[test]
fn a_lane_is_added_at_the_right_end_or_before_another() {
    let (board, applied, described) = apply(&[
        add_lane(None, "Bank", None),
        add_lane(Some("web"), "Web", Some("shop")),
        add_lane(Some("desk"), "Desk", Some("road")),
    ]);
    assert_eq!(
        lane_ids(&board),
        ["web", "shop", "depot", "desk", "road", "l-t1"]
    );
    assert_eq!(board.lanes[5].label, "Bank");
    assert_eq!(
        applied,
        vec![
            Applied::LaneAdded { id: "l-t1".into() },
            Applied::LaneAdded { id: "web".into() },
            Applied::LaneAdded { id: "desk".into() },
        ]
    );
    assert_eq!(
        described[..2],
        [
            OpDescription::LaneAdded {
                lane: mention("l-t1", "Bank"),
                before: None,
                group: None,
            },
            OpDescription::LaneAdded {
                lane: mention("web", "Web"),
                before: Some(mention("shop", "Shop")),
                group: None,
            },
        ]
    );
}

#[test]
fn a_lane_is_renamed_in_place() {
    let (board, applied, described) = apply(&[
        set_lane("shop", Some("Store"), None),
        set_lane("shop", Some("Store"), None),
    ]);
    assert_eq!(lane_ids(&board), ["shop", "depot", "road"]);
    assert_eq!(board.lanes[0].label, "Store");
    assert_eq!(applied[0], Applied::LaneSet { id: "shop".into() });
    let set = |renamed_from: Option<&str>| OpDescription::LaneSet {
        lane: mention("shop", "Store"),
        renamed_from: renamed_from.map(str::to_owned),
        moved: LaneMove::Kept,
        group: GroupChange::Kept,
    };
    // The second one sets the label it has.
    assert_eq!(described, vec![set(Some("Shop")), set(None)]);
}

#[test]
fn a_lane_moves_before_another_or_to_the_right_end() {
    let before = |id: &str, label: &str| LaneMove::Before(mention(id, label));
    let cases = [
        // Leftwards and rightwards.
        (
            "road",
            Some("shop"),
            ["road", "shop", "depot"],
            before("shop", "Shop"),
        ),
        (
            "shop",
            Some("road"),
            ["depot", "shop", "road"],
            before("road", "Road"),
        ),
        (
            "shop",
            None,
            ["depot", "road", "shop"],
            LaneMove::ToRightEnd,
        ),
        // Before itself, before its right neighbour and at the end already.
        (
            "depot",
            Some("depot"),
            ["shop", "depot", "road"],
            LaneMove::Kept,
        ),
        (
            "shop",
            Some("depot"),
            ["shop", "depot", "road"],
            LaneMove::Kept,
        ),
        ("road", None, ["shop", "depot", "road"], LaneMove::Kept),
    ];
    for (id, to, expected, expected_move) in cases {
        let (board, _, described) = apply(&[set_lane(id, None, Some(to))]);
        assert_eq!(lane_ids(&board), expected, "{id} before {to:?}");
        match &described[0] {
            OpDescription::LaneSet { moved, .. } => {
                assert_eq!(*moved, expected_move, "{id} before {to:?}")
            }
            other => panic!("expected a set lane, got {other:?}"),
        }
    }
}

#[test]
fn a_removed_lane_leaves_its_nodes_on_the_board_and_names_them() {
    let (board, applied, described) = apply(&[remove_lane("shop"), remove_lane("depot")]);
    assert_eq!(lane_ids(&board), ["road"]);
    assert_eq!(board.nodes.len(), 4);
    assert_eq!(lane_of(&board, "pick"), None);
    assert_eq!(lane_of(&board, "pack"), None);
    assert_eq!(lane_of(&board, "ship"), Some("road"));
    assert_eq!(board.edges, sample().edges);
    assert_eq!(
        applied,
        vec![
            Applied::LaneRemoved {
                id: "shop".into(),
                nodes: vec!["pick".into(), "pack".into()],
                group: None,
            },
            Applied::LaneRemoved {
                id: "depot".into(),
                nodes: vec![],
                group: None,
            },
        ]
    );
    assert_eq!(
        described[0],
        OpDescription::LaneRemoved {
            lane: mention("shop", "Shop"),
            nodes: vec![node_mention("pick", "Pick"), node_mention("pack", "Pack")],
            group: None,
        }
    );
}

#[test]
fn a_node_is_added_in_a_lane_moved_to_another_and_taken_out() {
    // The lane it is added in is added by the same batch.
    let (board, _, described) = apply(&[
        add_lane(Some("bank"), "Bank", None),
        add_node_in("pay", "bank"),
        move_node("pay", Some("shop")),
        move_node("pay", Some("shop")),
    ]);
    assert_eq!(lane_of(&board, "pay"), Some("shop"));
    let set = |lane| OpDescription::NodeSet {
        node: node_mention("pay", "PAY"),
        renamed_from: None,
        note: NoteChange::Kept,
        lane,
        group: GroupChange::Kept,
    };
    assert_eq!(
        described[1..],
        [
            OpDescription::NodeAdded {
                node: node_mention("pay", "PAY"),
                note: None,
                lane: Some(mention("bank", "Bank")),
                group: None,
            },
            set(LaneChange::Moved {
                from: Some(mention("bank", "Bank")),
                to: Some(mention("shop", "Shop")),
            }),
            set(LaneChange::Kept),
        ]
    );

    let (board, _, described) = apply(&[move_node("pick", None), move_node("idea", None)]);
    assert_eq!(lane_of(&board, "pick"), None);
    let lanes: Vec<&LaneChange> = described
        .iter()
        .map(|description| match description {
            OpDescription::NodeSet { lane, .. } => lane,
            other => panic!("expected a set node, got {other:?}"),
        })
        .collect();
    assert_eq!(
        lanes,
        [
            &LaneChange::Moved {
                from: Some(mention("shop", "Shop")),
                to: None,
            },
            &LaneChange::Kept,
        ]
    );
}

#[test]
fn a_set_node_without_a_lane_leaves_the_node_in_its_lane() {
    let (board, _, _) = apply(&[BoardOp::SetNode {
        id: "pick".into(),
        label: Some("Pick up".to_owned()),
        note: None,
        lane: None,
        group: None,
    }]);
    assert_eq!(lane_of(&board, "pick"), Some("shop"));
}

#[test]
fn an_unknown_lane_is_refused_wherever_an_operation_names_one() {
    for op in [
        add_lane(None, "Bank", Some("zz")),
        set_lane("shop", None, Some(Some("zz"))),
        set_lane("zz", Some("Z"), None),
        remove_lane("zz"),
        add_node_in("pay", "zz"),
        move_node("pick", Some("zz")),
    ] {
        assert_unknown_lane(&refusal(op));
    }
}

#[test]
fn a_lane_id_in_use_or_unusable_is_refused() {
    let err = refusal(add_lane(Some("shop"), "Another", None));
    assert!(
        matches!(err, BoardError::DuplicateLane { ref id } if id.as_str() == "shop"),
        "{err:?}"
    );
    let err = refusal(add_lane(Some("Bad Id"), "Bad", None));
    assert!(
        matches!(
            err,
            BoardError::InvalidId {
                kind: IdKind::Lane,
                ..
            }
        ),
        "{err:?}"
    );
}

#[test]
fn a_lane_label_is_one_line_and_not_empty() {
    for op in [
        add_lane(Some("shop2"), " ", None),
        set_lane("shop", Some(""), None),
    ] {
        let err = refusal(op);
        assert!(
            matches!(
                err,
                BoardError::EmptyText {
                    field: TextField::LaneLabel(_)
                }
            ),
            "{err:?}"
        );
    }
    let err = refusal(set_lane("shop", Some("a\nb"), None));
    assert!(
        matches!(
            err,
            BoardError::LineBreak { field: TextField::LaneLabel(ref id) } if id.as_str() == "shop"
        ),
        "{err:?}"
    );
}

#[test]
fn a_batch_refused_at_a_lane_changes_nothing() {
    let board = sample();
    let err = board
        .apply(
            &[remove_lane("shop"), move_node("ship", Some("shop"))],
            &mut CountingMint(0),
        )
        .unwrap_err();
    assert_eq!(err.to_string(), "operation 1: no lane has id \"shop\"");
    assert_eq!(board, sample());
}

#[test]
fn validate_reports_each_broken_rule_about_lanes() {
    sample().validate().unwrap();

    let mut board = sample();
    board.lanes[1].id = "shop".into();
    let err = board.validate().unwrap_err();
    assert!(
        matches!(err, BoardError::DuplicateLane { ref id } if id.as_str() == "shop"),
        "{err:?}"
    );

    let mut board = sample();
    board.lanes[1].label = String::new();
    let err = board.validate().unwrap_err();
    assert!(
        matches!(
            err,
            BoardError::EmptyText { field: TextField::LaneLabel(ref id) } if id.as_str() == "depot"
        ),
        "{err:?}"
    );

    let mut board = sample();
    board.nodes[3].lane = Some("zz".into());
    let err = board.validate().unwrap_err();
    assert!(
        matches!(
            err,
            BoardError::DanglingLane { ref node, ref lane }
                if node.as_str() == "idea" && lane.as_str() == "zz"
        ),
        "{err:?}"
    );
}
