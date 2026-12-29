//! Lanes in groups: which group a lane is in, and its place among its
//! siblings, on the board of [`super::testing::sample`].

use super::testing::{apply, lanes_in, mention, moved, place_of, refusal};
use super::*;

fn add_lane(id: &str, before: Option<&str>, group: Option<&str>) -> BoardOp {
    BoardOp::AddLane {
        id: Some(id.into()),
        label: id.to_uppercase(),
        before: before.map(LaneId::from),
        group: group.map(GroupId::from),
    }
}

fn set_lane(id: &str, before: Option<Option<&str>>, group: Option<Option<&str>>) -> BoardOp {
    BoardOp::SetLane {
        id: id.into(),
        label: None,
        before: before.map(|before| before.map(LaneId::from)),
        group: group.map(|group| group.map(GroupId::from)),
    }
}

fn remove_lane(id: &str) -> BoardOp {
    BoardOp::RemoveLane { id: id.into() }
}

fn lane(id: &str, label: &str) -> LaneMention {
    LaneMention {
        id: id.into(),
        label: label.to_owned(),
    }
}

#[test]
fn a_lane_is_added_in_a_group_at_the_right_end_or_before_a_sibling() {
    let (board, _, described) = apply(&[
        add_lane("bank", None, Some("subnet")),
        add_lane("desk", Some("depot"), Some("subnet")),
    ]);
    assert_eq!(
        lanes_in(&board, Some("subnet")),
        ["shop", "desk", "depot", "bank"]
    );
    assert_eq!(lanes_in(&board, Some("vpc")), ["web", "road"]);
    assert_eq!(
        described,
        vec![
            OpDescription::LaneAdded {
                lane: lane("bank", "BANK"),
                before: None,
                group: Some(mention("subnet", "Subnet")),
            },
            OpDescription::LaneAdded {
                lane: lane("desk", "DESK"),
                before: Some(lane("depot", "Depot")),
                group: Some(mention("subnet", "Subnet")),
            },
        ]
    );
}

#[test]
fn a_lane_moves_into_between_and_out_of_groups() {
    let subnet = ("subnet", "Subnet");
    let vpc = ("vpc", "VPC");
    let cases = [
        // Into a group, at the right end unless `before` says otherwise. Naming
        // the lane itself is the same as leaving `before` out.
        (
            set_lane("yard", None, Some(Some("subnet"))),
            vec!["shop", "depot", "yard"],
            LaneMove::ToRightEnd,
            moved(None, Some(subnet)),
        ),
        (
            set_lane("yard", Some(None), Some(Some("subnet"))),
            vec!["shop", "depot", "yard"],
            LaneMove::ToRightEnd,
            moved(None, Some(subnet)),
        ),
        (
            set_lane("yard", Some(Some("yard")), Some(Some("subnet"))),
            vec!["shop", "depot", "yard"],
            LaneMove::ToRightEnd,
            moved(None, Some(subnet)),
        ),
        (
            set_lane("yard", Some(Some("depot")), Some(Some("subnet"))),
            vec!["shop", "yard", "depot"],
            LaneMove::Before(lane("depot", "Depot")),
            moved(None, Some(subnet)),
        ),
        // From one group to another. `web` stands before `depot` in the list
        // already, and still has moved.
        (
            set_lane("web", None, Some(Some("subnet"))),
            vec!["shop", "depot", "web"],
            LaneMove::ToRightEnd,
            moved(Some(vpc), Some(subnet)),
        ),
        (
            set_lane("web", Some(Some("depot")), Some(Some("subnet"))),
            vec!["shop", "web", "depot"],
            LaneMove::Before(lane("depot", "Depot")),
            moved(Some(vpc), Some(subnet)),
        ),
        // Out of a group.
        (
            set_lane("shop", None, Some(None)),
            vec!["yard", "shop"],
            LaneMove::ToRightEnd,
            moved(Some(subnet), None),
        ),
        (
            set_lane("shop", Some(Some("yard")), Some(None)),
            vec!["shop", "yard"],
            LaneMove::Before(lane("yard", "Yard")),
            moved(Some(subnet), None),
        ),
        // Into the group it is in.
        (
            set_lane("shop", None, Some(Some("subnet"))),
            vec!["shop", "depot"],
            LaneMove::Kept,
            GroupChange::Kept,
        ),
    ];
    for (op, siblings, expected_move, expected_change) in cases {
        let BoardOp::SetLane { id, .. } = &op else {
            panic!("expected a set lane, got {op:?}");
        };
        let (board, _, described) = apply(std::slice::from_ref(&op));
        let group = board.lane(id).unwrap().group.as_ref().map(GroupId::as_str);
        assert_eq!(lanes_in(&board, group), siblings, "{op:?}");
        match &described[0] {
            OpDescription::LaneSet { moved, group, .. } => {
                assert_eq!((moved, group), (&expected_move, &expected_change), "{op:?}")
            }
            other => panic!("expected a set lane, got {other:?}"),
        }
    }
}

#[test]
fn a_node_in_a_lane_that_changes_group_stays_in_the_lane() {
    let (board, _, _) = apply(&[set_lane("shop", None, Some(Some("vpc")))]);
    assert_eq!(place_of(&board, "pick"), (Some("shop"), None));
}

#[test]
fn a_lane_is_reordered_among_its_siblings() {
    let cases = [
        ("depot", Some("shop"), ["depot", "shop"], true),
        ("shop", None, ["depot", "shop"], true),
        // `web` stands between them in the list, and is no sibling.
        ("shop", Some("depot"), ["shop", "depot"], false),
        // The right end is that of the siblings, not of the list.
        ("depot", None, ["shop", "depot"], false),
        ("shop", Some("shop"), ["shop", "depot"], false),
    ];
    for (id, before, expected, has_moved) in cases {
        let (board, _, described) = apply(&[set_lane(id, Some(before), None)]);
        assert_eq!(
            lanes_in(&board, Some("subnet")),
            expected,
            "{id} before {before:?}"
        );
        assert_eq!(lanes_in(&board, Some("vpc")), ["web", "road"]);
        match &described[0] {
            OpDescription::LaneSet { moved, group, .. } => {
                assert_eq!(
                    *moved != LaneMove::Kept,
                    has_moved,
                    "{id} before {before:?}"
                );
                assert_eq!(*group, GroupChange::Kept);
            }
            other => panic!("expected a set lane, got {other:?}"),
        }
    }
}

#[test]
fn a_before_that_is_not_a_sibling_is_refused() {
    for (op, lane, before) in [
        // Another group, no group, and a group against none.
        (add_lane("bank", Some("web"), Some("subnet")), "bank", "web"),
        (add_lane("bank", Some("web"), None), "bank", "web"),
        (set_lane("shop", Some(Some("web")), None), "shop", "web"),
        (set_lane("yard", Some(Some("shop")), None), "yard", "shop"),
        // Judged by the group the lane is in afterwards.
        (
            set_lane("shop", Some(Some("depot")), Some(Some("vpc"))),
            "shop",
            "depot",
        ),
    ] {
        let err = refusal(op);
        assert!(
            matches!(
                err,
                BoardError::LaneNotSibling { lane: ref found, before: ref named }
                    if found.as_str() == lane && named.as_str() == before
            ),
            "{err:?}"
        );
    }
}

#[test]
fn a_removed_lane_leaves_its_nodes_in_the_group_it_was_in_or_in_none() {
    let (board, applied, described) = apply(&[remove_lane("shop"), remove_lane("yard")]);
    assert_eq!(place_of(&board, "pick"), (None, Some("subnet")));
    assert_eq!(place_of(&board, "ship"), (None, None));
    assert_eq!(
        applied,
        vec![
            Applied::LaneRemoved {
                id: "shop".into(),
                nodes: vec!["pick".into()],
                group: Some("subnet".into()),
            },
            Applied::LaneRemoved {
                id: "yard".into(),
                nodes: vec!["ship".into()],
                group: None,
            },
        ]
    );
    assert_eq!(
        described[0],
        OpDescription::LaneRemoved {
            lane: lane("shop", "Shop"),
            nodes: vec![NodeMention {
                id: "pick".into(),
                label: "Pick".to_owned(),
            }],
            group: Some(mention("subnet", "Subnet")),
        }
    );
}
