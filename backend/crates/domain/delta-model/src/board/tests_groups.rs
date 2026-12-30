//! The groups of a board: the operations on them, which group a node is
//! directly in, and the rules both obey.

use super::testing::{apply, lanes_in, mention, moved, place_of, refusal, sample, CountingMint};
use super::*;

fn add_group(id: Option<&str>, label: &str, outer: Option<&str>) -> BoardOp {
    add_group_before(id, label, None, outer)
}

fn add_group_before(
    id: Option<&str>,
    label: &str,
    before: Option<&str>,
    outer: Option<&str>,
) -> BoardOp {
    BoardOp::AddGroup {
        id: id.map(GroupId::from),
        label: label.to_owned(),
        before: before.map(GroupId::from),
        group: outer.map(GroupId::from),
    }
}

/// The ids of the groups directly in `outer`, in the board's order.
fn groups_in<'a>(board: &'a Board, outer: Option<&str>) -> Vec<&'a str> {
    board
        .groups
        .iter()
        .filter(|group| group.group.as_ref().map(GroupId::as_str) == outer)
        .map(|group| group.id.as_str())
        .collect()
}

fn set_group(id: &str, label: Option<&str>, outer: Option<Option<&str>>) -> BoardOp {
    BoardOp::SetGroup {
        id: id.into(),
        label: label.map(str::to_owned),
        group: outer.map(|outer| outer.map(GroupId::from)),
    }
}

fn remove_group(id: &str) -> BoardOp {
    BoardOp::RemoveGroup { id: id.into() }
}

fn add_node(id: &str, lane: Option<&str>, group: Option<&str>) -> BoardOp {
    BoardOp::AddNode {
        id: Some(id.into()),
        label: id.to_uppercase(),
        note: None,
        lane: lane.map(LaneId::from),
        group: group.map(GroupId::from),
    }
}

fn move_node(id: &str, lane: Option<Option<&str>>, group: Option<Option<&str>>) -> BoardOp {
    BoardOp::SetNode {
        id: id.into(),
        label: None,
        note: None,
        lane: lane.map(|lane| lane.map(LaneId::from)),
        group: group.map(|group| group.map(GroupId::from)),
    }
}

fn outer_of<'a>(board: &'a Board, group: &str) -> Option<&'a str> {
    let group = board
        .group(&group.into())
        .expect("the group is on the board");
    group.group.as_ref().map(GroupId::as_str)
}

#[test]
fn a_group_is_added_at_the_top_or_in_another_group() {
    // The second one goes in a group the same batch added.
    let (board, applied, described) = apply(&[
        add_group(Some("region"), "Region", None),
        add_group(None, "Zone", Some("region")),
    ]);
    assert_eq!(outer_of(&board, "region"), None);
    assert_eq!(outer_of(&board, "g-t1"), Some("region"));
    assert_eq!(board.group(&"g-t1".into()).unwrap().label, "Zone");
    assert_eq!(
        applied,
        vec![
            Applied::GroupAdded {
                id: "region".into()
            },
            Applied::GroupAdded { id: "g-t1".into() },
        ]
    );
    assert_eq!(
        described,
        vec![
            OpDescription::GroupAdded {
                group: mention("region", "Region"),
                outer: None,
            },
            OpDescription::GroupAdded {
                group: mention("g-t1", "Zone"),
                outer: Some(mention("region", "Region")),
            },
        ]
    );
}

#[test]
fn a_group_goes_before_the_sibling_named_or_after_its_siblings() {
    let (board, _, _) = apply(&[
        add_group_before(Some("edge"), "Edge", Some("vpc"), None),
        add_group(Some("tail"), "Tail", None),
        add_group_before(Some("cage"), "Cage", Some("rack"), Some("subnet")),
    ]);
    assert_eq!(groups_in(&board, None), vec!["edge", "vpc", "tail"]);
    assert_eq!(groups_in(&board, Some("subnet")), vec!["cage", "rack"]);
}

#[test]
fn a_group_before_an_unknown_group_or_one_that_is_not_its_sibling_is_refused() {
    let err = refusal(add_group_before(Some("edge"), "Edge", Some("zz"), None));
    assert!(
        matches!(err, BoardError::UnknownGroup { ref id } if id.as_str() == "zz"),
        "{err:?}"
    );
    let err = refusal(add_group_before(Some("edge"), "Edge", Some("subnet"), None));
    assert!(
        matches!(
            err,
            BoardError::GroupNotSibling { ref group, ref before }
                if group.as_str() == "edge" && before.as_str() == "subnet"
        ),
        "{err:?}"
    );
}

#[test]
fn a_group_is_renamed_in_place() {
    let (board, applied, described) = apply(&[
        set_group("subnet", Some("Private"), None),
        set_group("subnet", Some("Private"), Some(Some("vpc"))),
    ]);
    let group = board.group(&"subnet".into()).unwrap();
    assert_eq!(group.label, "Private");
    assert_eq!(outer_of(&board, "subnet"), Some("vpc"));
    assert_eq!(
        applied[0],
        Applied::GroupSet {
            id: "subnet".into()
        }
    );
    let set = |renamed_from: Option<&str>| OpDescription::GroupSet {
        group: mention("subnet", "Private"),
        renamed_from: renamed_from.map(str::to_owned),
        outer: GroupChange::Kept,
    };
    // The second one gives the label and the group it has.
    assert_eq!(described, vec![set(Some("Subnet")), set(None)]);
}

#[test]
fn a_group_moves_into_another_and_out_to_the_top() {
    let (board, _, described) = apply(&[
        set_group("rack", None, Some(Some("vpc"))),
        set_group("rack", Some("Shelf"), Some(None)),
        set_group("vpc", None, Some(Some("rack"))),
    ]);
    assert_eq!(outer_of(&board, "rack"), None);
    assert_eq!(outer_of(&board, "vpc"), Some("rack"));
    assert_eq!(outer_of(&board, "subnet"), Some("vpc"));
    assert_eq!(
        described,
        vec![
            OpDescription::GroupSet {
                group: mention("rack", "Rack"),
                renamed_from: None,
                outer: moved(Some(("subnet", "Subnet")), Some(("vpc", "VPC"))),
            },
            OpDescription::GroupSet {
                group: mention("rack", "Shelf"),
                renamed_from: Some("Rack".to_owned()),
                outer: moved(Some(("vpc", "VPC")), None),
            },
            OpDescription::GroupSet {
                group: mention("vpc", "VPC"),
                renamed_from: None,
                outer: moved(None, Some(("rack", "Shelf"))),
            },
        ]
    );
}

#[test]
fn a_group_put_in_itself_or_in_a_group_inside_it_is_refused() {
    for (id, outer) in [("vpc", "vpc"), ("vpc", "subnet"), ("vpc", "rack")] {
        let err = refusal(set_group(id, None, Some(Some(outer))));
        assert!(
            matches!(err, BoardError::GroupCycle { id: ref found } if found.as_str() == id),
            "{id} in {outer}: {err:?}"
        );
    }
}

#[test]
fn a_removed_group_leaves_what_was_in_it_one_level_out() {
    let (board, applied, described) = apply(&[remove_group("subnet")]);
    assert!(board.group(&"subnet".into()).is_none());
    assert_eq!(place_of(&board, "api"), (None, Some("vpc")));
    // A node in one of its lanes stays in that lane.
    assert_eq!(place_of(&board, "pick"), (Some("shop"), None));
    assert_eq!(outer_of(&board, "rack"), Some("vpc"));
    assert_eq!(
        lanes_in(&board, Some("vpc")),
        ["web", "road", "shop", "depot"]
    );
    assert_eq!(lanes_in(&board, None), ["yard"]);
    assert_eq!(
        applied,
        vec![Applied::GroupRemoved {
            id: "subnet".into(),
            nodes: vec!["api".into()],
            lanes: vec!["shop".into(), "depot".into()],
            groups: vec!["rack".into()],
            group: Some("vpc".into()),
        }]
    );
    let lane = |id: &str, label: &str| LaneMention {
        id: id.into(),
        label: label.to_owned(),
    };
    assert_eq!(
        described,
        vec![OpDescription::GroupRemoved {
            group: mention("subnet", "Subnet"),
            nodes: vec![NodeMention {
                id: "api".into(),
                label: "API".to_owned(),
            }],
            lanes: vec![lane("shop", "Shop"), lane("depot", "Depot")],
            groups: vec![mention("rack", "Rack")],
            outer: Some(mention("vpc", "VPC")),
        }]
    );
}

#[test]
fn a_removed_group_at_the_top_leaves_what_was_in_it_in_none() {
    let (board, applied, _) = apply(&[remove_group("vpc")]);
    assert_eq!(place_of(&board, "db"), (None, None));
    assert_eq!(outer_of(&board, "subnet"), None);
    assert_eq!(lanes_in(&board, None), ["yard", "web", "road"]);
    assert_eq!(lanes_in(&board, Some("subnet")), ["shop", "depot"]);
    assert_eq!(
        applied,
        vec![Applied::GroupRemoved {
            id: "vpc".into(),
            nodes: vec!["db".into()],
            lanes: vec!["web".into(), "road".into()],
            groups: vec!["subnet".into()],
            group: None,
        }]
    );
}

#[test]
fn a_removed_empty_group_leaves_the_rest_as_it_was() {
    let (board, applied, _) = apply(&[remove_group("rack")]);
    let mut expected = sample();
    expected.groups.remove(0);
    assert_eq!(board, expected);
    assert_eq!(
        applied,
        vec![Applied::GroupRemoved {
            id: "rack".into(),
            nodes: vec![],
            lanes: vec![],
            groups: vec![],
            group: Some("subnet".into()),
        }]
    );
}

#[test]
fn a_node_goes_between_lanes_groups_and_the_top() {
    let subnet = ("subnet", "Subnet");
    let vpc = ("vpc", "VPC");
    let lane = |from: Option<(&str, &str)>, to: Option<(&str, &str)>| {
        let named = |lane: Option<(&str, &str)>| {
            lane.map(|(id, label)| LaneMention {
                id: id.into(),
                label: label.to_owned(),
            })
        };
        LaneChange::Moved {
            from: named(from),
            to: named(to),
        }
    };
    let shop = ("shop", "Shop");
    let cases = [
        // From a lane to a group, and from a group to a lane.
        (
            move_node("pick", None, Some(Some("vpc"))),
            (None, Some("vpc")),
            lane(Some(shop), None),
            moved(None, Some(vpc)),
        ),
        (
            move_node("api", Some(Some("shop")), None),
            (Some("shop"), None),
            lane(None, Some(shop)),
            moved(Some(subnet), None),
        ),
        // The same with a `null` for the place left.
        (
            move_node("pick", Some(None), Some(Some("vpc"))),
            (None, Some("vpc")),
            lane(Some(shop), None),
            moved(None, Some(vpc)),
        ),
        (
            move_node("api", Some(Some("shop")), Some(None)),
            (Some("shop"), None),
            lane(None, Some(shop)),
            moved(Some(subnet), None),
        ),
        // Between groups, to the one it is in, and out to the top.
        (
            move_node("api", None, Some(Some("vpc"))),
            (None, Some("vpc")),
            LaneChange::Kept,
            moved(Some(subnet), Some(vpc)),
        ),
        (
            move_node("api", None, Some(Some("subnet"))),
            (None, Some("subnet")),
            LaneChange::Kept,
            GroupChange::Kept,
        ),
        (
            move_node("api", None, Some(None)),
            (None, None),
            LaneChange::Kept,
            moved(Some(subnet), None),
        ),
        // Out of a lane that is in a group: in no container, that group
        // included.
        (
            move_node("pick", Some(None), None),
            (None, None),
            lane(Some(shop), None),
            GroupChange::Kept,
        ),
        // `null` for the kind of container it is not in.
        (
            move_node("api", Some(None), None),
            (None, Some("subnet")),
            LaneChange::Kept,
            GroupChange::Kept,
        ),
        (
            move_node("pick", None, Some(None)),
            (Some("shop"), None),
            LaneChange::Kept,
            GroupChange::Kept,
        ),
    ];
    for (op, place, lane, group) in cases {
        let BoardOp::SetNode { id, .. } = &op else {
            panic!("expected a set node, got {op:?}");
        };
        let (board, _, described) = apply(std::slice::from_ref(&op));
        assert_eq!(place_of(&board, id.as_str()), place, "{op:?}");
        assert_eq!(
            described,
            vec![OpDescription::NodeSet {
                node: NodeMention {
                    id: id.clone(),
                    label: sample().node(id).unwrap().label.clone(),
                },
                renamed_from: None,
                note: NoteChange::Kept,
                lane,
                group,
            }],
            "{op:?}"
        );
    }
}

#[test]
fn a_node_is_added_in_a_group() {
    let (board, _, described) = apply(&[add_node("queue", None, Some("subnet"))]);
    assert_eq!(place_of(&board, "queue"), (None, Some("subnet")));
    assert_eq!(
        described,
        vec![OpDescription::NodeAdded {
            node: NodeMention {
                id: "queue".into(),
                label: "QUEUE".to_owned(),
            },
            note: None,
            lane: None,
            group: Some(mention("subnet", "Subnet")),
        }]
    );
}

#[test]
fn a_lane_and_a_group_together_are_refused() {
    for (op, id) in [
        (add_node("queue", Some("shop"), Some("subnet")), "queue"),
        (
            move_node("idea", Some(Some("shop")), Some(Some("vpc"))),
            "idea",
        ),
    ] {
        let err = refusal(op);
        assert!(
            matches!(err, BoardError::TwoContainers { ref node } if node.as_str() == id),
            "{err:?}"
        );
    }
}

#[test]
fn an_unknown_group_is_refused_wherever_an_operation_names_one() {
    for op in [
        add_group(None, "Zone", Some("zz")),
        set_group("zz", Some("Z"), None),
        set_group("rack", None, Some(Some("zz"))),
        remove_group("zz"),
        add_node("queue", None, Some("zz")),
        move_node("api", None, Some(Some("zz"))),
        BoardOp::AddLane {
            id: None,
            label: "Bank".to_owned(),
            before: None,
            group: Some("zz".into()),
        },
        BoardOp::SetLane {
            id: "shop".into(),
            label: None,
            before: None,
            group: Some(Some("zz".into())),
        },
    ] {
        let err = refusal(op);
        assert!(
            matches!(err, BoardError::UnknownGroup { ref id } if id.as_str() == "zz"),
            "{err:?}"
        );
    }
}

#[test]
fn a_group_id_or_label_that_breaks_a_rule_is_refused() {
    let err = refusal(add_group(Some("vpc"), "Another", None));
    assert!(
        matches!(err, BoardError::DuplicateGroup { ref id } if id.as_str() == "vpc"),
        "{err:?}"
    );
    let err = refusal(add_group(Some("Bad Id"), "Bad", None));
    assert!(
        matches!(
            err,
            BoardError::InvalidId {
                kind: IdKind::Group,
                ..
            }
        ),
        "{err:?}"
    );
    for op in [
        add_group(Some("zone"), " ", None),
        set_group("vpc", Some(""), None),
    ] {
        let err = refusal(op);
        assert!(
            matches!(
                err,
                BoardError::EmptyText {
                    field: TextField::GroupLabel(_)
                }
            ),
            "{err:?}"
        );
    }
    let err = refusal(set_group("vpc", Some("a\nb"), None));
    assert!(
        matches!(
            err,
            BoardError::LineBreak {
                field: TextField::GroupLabel(_)
            }
        ),
        "{err:?}"
    );
}

/// Why the sample changed by `break_it` is not a valid board.
fn invalid(break_it: impl FnOnce(&mut Board)) -> BoardError {
    let mut board = sample();
    break_it(&mut board);
    board.validate().unwrap_err()
}

#[test]
fn validate_reports_each_broken_rule_about_groups() {
    sample().validate().unwrap();

    let err = invalid(|board| board.groups[0].id = "vpc".into());
    assert!(
        matches!(err, BoardError::DuplicateGroup { ref id } if id.as_str() == "vpc"),
        "{err:?}"
    );

    let err = invalid(|board| board.groups[1].label = String::new());
    assert!(
        matches!(
            err,
            BoardError::EmptyText { field: TextField::GroupLabel(ref id) }
                if id.as_str() == "subnet"
        ),
        "{err:?}"
    );

    let err = invalid(|board| board.nodes[2].group = Some("vpc".into()));
    assert!(
        matches!(err, BoardError::TwoContainers { ref node } if node.as_str() == "pick"),
        "{err:?}"
    );

    let dangling = [
        (
            invalid(|board| board.nodes[4].group = Some("zz".into())),
            GroupMember::Node("idea".into()),
            "node \"idea\" names group \"zz\", which does not exist",
        ),
        (
            invalid(|board| board.lanes[0].group = Some("zz".into())),
            GroupMember::Lane("shop".into()),
            "lane \"shop\" names group \"zz\", which does not exist",
        ),
        (
            invalid(|board| board.groups[2].group = Some("zz".into())),
            GroupMember::Group("vpc".into()),
            "group \"vpc\" names group \"zz\", which does not exist",
        ),
    ];
    for (err, expected, message) in dangling {
        assert_eq!(err.to_string(), message);
        assert!(
            matches!(
                err,
                BoardError::DanglingGroup { ref member, ref group }
                    if *member == expected && group.as_str() == "zz"
            ),
            "{err:?}"
        );
    }
}

#[test]
fn validate_reports_groups_in_a_cycle() {
    let err = invalid(|board| board.groups[2].group = Some("vpc".into()));
    assert!(
        matches!(err, BoardError::GroupCycle { ref id } if id.as_str() == "vpc"),
        "{err:?}"
    );

    // `rack` leads into the cycle and is not in it.
    let err = invalid(|board| board.groups[2].group = Some("subnet".into()));
    assert!(
        matches!(err, BoardError::GroupCycle { ref id } if id.as_str() == "subnet"),
        "{err:?}"
    );
}

#[test]
fn a_long_chain_of_groups_is_validated_and_changed() {
    const DEPTH: usize = 10_000;
    let mut board = Board::new("b-1".into(), "Deep".to_owned()).unwrap();
    board.groups = (0..DEPTH)
        .map(|depth| Group {
            id: format!("g-{depth}").into(),
            label: format!("Level {depth}"),
            group: (depth > 0).then(|| format!("g-{}", depth - 1).into()),
        })
        .collect();
    board.validate().unwrap();
    let innermost = format!("g-{}", DEPTH - 1);

    let err = board
        .apply(
            &[set_group("g-0", None, Some(Some(&innermost)))],
            &mut CountingMint(0),
        )
        .unwrap_err();
    assert_eq!(
        err.to_string(),
        "operation 0: group \"g-0\" is inside itself"
    );

    board.groups[0].group = Some(innermost.into());
    let err = board.validate().unwrap_err();
    assert!(matches!(err, BoardError::GroupCycle { .. }), "{err:?}");
}
