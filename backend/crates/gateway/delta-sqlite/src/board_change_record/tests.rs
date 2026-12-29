use delta_model::{
    EdgeMention, GroupChange, GroupMention, LaneChange, LaneMention, LaneMove, NodeMention,
    NoteChange, OpDescription,
};

use super::{decode_op, encode_op};

fn mention(id: &str, label: &str) -> NodeMention {
    NodeMention {
        id: id.into(),
        label: label.into(),
    }
}

#[test]
fn a_node_removal_round_trips_with_its_edges() {
    let op = OpDescription::NodeRemoved {
        node: mention("c", "Cache"),
        edges: vec![EdgeMention {
            id: "e-1".into(),
            from: mention("c", "Cache"),
            to: mention("d", "Database"),
            label: Some("reads".into()),
        }],
    };
    let json = encode_op(&op).unwrap();
    assert!(json.starts_with(r#"{"kind":"node_removed","#), "{json}");
    assert_eq!(decode_op(&json).unwrap(), op);
}

#[test]
fn a_note_change_round_trips() {
    for note in [
        NoteChange::Kept,
        NoteChange::Set("text".into()),
        NoteChange::Cleared,
    ] {
        let op = OpDescription::NodeSet {
            node: NodeMention {
                id: "a".into(),
                label: "A".into(),
            },
            renamed_from: Some("Old".into()),
            note,
            lane: LaneChange::Kept,
            group: GroupChange::Kept,
        };
        assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
    }
}

#[test]
fn an_edge_set_written_before_ends_could_move_still_reads() {
    let json = r#"{"kind":"edge_set","edge":{"id":"e-1","from":{"id":"a","label":"A"},"to":{"id":"b","label":"B"},"label":"puts"},"old_label":"enqueues"}"#;
    assert_eq!(
        decode_op(json).unwrap(),
        OpDescription::EdgeSet {
            edge: EdgeMention {
                id: "e-1".into(),
                from: mention("a", "A"),
                to: mention("b", "B"),
                label: Some("puts".into()),
            },
            old_label: Some("enqueues".into()),
            old_from: None,
            old_to: None,
        }
    );
}

#[test]
fn a_moved_edge_round_trips_with_its_old_ends() {
    let op = OpDescription::EdgeSet {
        edge: EdgeMention {
            id: "e-1".into(),
            from: mention("c", "Cache"),
            to: mention("d", "Database"),
            label: None,
        },
        old_label: None,
        old_from: Some(mention("a", "API")),
        old_to: Some(mention("b", "Queue")),
    };
    assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
}

#[test]
fn a_title_change_round_trips() {
    let op = OpDescription::BoardSet {
        title: "Checkout".into(),
        renamed_from: Some("Sample".into()),
    };
    let json = encode_op(&op).unwrap();
    assert!(json.starts_with(r#"{"kind":"board_set","#), "{json}");
    assert_eq!(decode_op(&json).unwrap(), op);
}

fn lane(id: &str, label: &str) -> LaneMention {
    LaneMention {
        id: id.into(),
        label: label.into(),
    }
}

#[test]
fn each_lane_operation_round_trips() {
    let set = |moved| OpDescription::LaneSet {
        lane: lane("shop", "Shop"),
        renamed_from: Some("Store".into()),
        moved,
        group: GroupChange::Kept,
    };
    for op in [
        OpDescription::LaneAdded {
            lane: lane("shop", "Shop"),
            before: Some(lane("depot", "Depot")),
            group: None,
        },
        OpDescription::LaneAdded {
            lane: lane("shop", "Shop"),
            before: None,
            group: None,
        },
        set(LaneMove::Kept),
        set(LaneMove::Before(lane("depot", "Depot"))),
        set(LaneMove::ToRightEnd),
        OpDescription::LaneRemoved {
            lane: lane("shop", "Shop"),
            nodes: vec![mention("a", "Pack")],
            group: None,
        },
    ] {
        assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
    }
}

#[test]
fn a_nodes_lane_and_its_change_round_trip() {
    for op in [
        OpDescription::NodeAdded {
            node: mention("a", "Pack"),
            note: None,
            lane: Some(lane("shop", "Shop")),
            group: None,
        },
        OpDescription::NodeSet {
            node: mention("a", "Pack"),
            renamed_from: None,
            note: NoteChange::Kept,
            lane: LaneChange::Moved {
                from: Some(lane("shop", "Shop")),
                to: None,
            },
            group: GroupChange::Kept,
        },
    ] {
        assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
    }
}

fn group(id: &str, label: &str) -> GroupMention {
    GroupMention {
        id: id.into(),
        label: label.into(),
    }
}

/// The change from the group `vpc` to none.
fn left_vpc() -> GroupChange {
    GroupChange::Moved {
        from: Some(group("vpc", "VPC")),
        to: None,
    }
}

#[test]
fn each_group_operation_round_trips() {
    for op in [
        OpDescription::GroupAdded {
            group: group("subnet", "Subnet"),
            outer: Some(group("vpc", "VPC")),
        },
        OpDescription::GroupAdded {
            group: group("vpc", "VPC"),
            outer: None,
        },
        OpDescription::GroupSet {
            group: group("subnet", "Subnet"),
            renamed_from: Some("Private".into()),
            outer: GroupChange::Kept,
        },
        OpDescription::GroupSet {
            group: group("subnet", "Subnet"),
            renamed_from: None,
            outer: left_vpc(),
        },
        OpDescription::GroupRemoved {
            group: group("subnet", "Subnet"),
            nodes: vec![mention("a", "API")],
            lanes: vec![lane("shop", "Shop")],
            groups: vec![group("rack", "Rack")],
            outer: Some(group("vpc", "VPC")),
        },
    ] {
        assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
    }
}

#[test]
fn the_group_of_a_lane_or_node_operation_round_trips() {
    for op in [
        OpDescription::LaneAdded {
            lane: lane("shop", "Shop"),
            before: None,
            group: Some(group("vpc", "VPC")),
        },
        OpDescription::LaneSet {
            lane: lane("shop", "Shop"),
            renamed_from: None,
            moved: LaneMove::ToRightEnd,
            group: left_vpc(),
        },
        OpDescription::LaneRemoved {
            lane: lane("shop", "Shop"),
            nodes: vec![mention("a", "API")],
            group: Some(group("vpc", "VPC")),
        },
        OpDescription::NodeAdded {
            node: mention("a", "API"),
            note: None,
            lane: None,
            group: Some(group("vpc", "VPC")),
        },
        OpDescription::NodeSet {
            node: mention("a", "API"),
            renamed_from: None,
            note: NoteChange::Kept,
            lane: LaneChange::Moved {
                from: None,
                to: Some(lane("shop", "Shop")),
            },
            group: left_vpc(),
        },
    ] {
        assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
    }
}

#[test]
fn records_written_before_boards_had_groups_still_read() {
    let shop = r#"{"id":"shop","label":"Shop"}"#;
    let node = r#"{"id":"a","label":"A"}"#;
    for (json, op) in [
        (
            format!(r#"{{"kind":"lane_added","lane":{shop},"before":null}}"#),
            OpDescription::LaneAdded {
                lane: lane("shop", "Shop"),
                before: None,
                group: None,
            },
        ),
        (
            format!(
                r#"{{"kind":"lane_set","lane":{shop},"renamed_from":null,"moved":{{"change":"to_right_end"}}}}"#
            ),
            OpDescription::LaneSet {
                lane: lane("shop", "Shop"),
                renamed_from: None,
                moved: LaneMove::ToRightEnd,
                group: GroupChange::Kept,
            },
        ),
        (
            format!(r#"{{"kind":"lane_removed","lane":{shop},"nodes":[{node}]}}"#),
            OpDescription::LaneRemoved {
                lane: lane("shop", "Shop"),
                nodes: vec![mention("a", "A")],
                group: None,
            },
        ),
        (
            format!(r#"{{"kind":"node_added","node":{node},"note":null,"lane":{shop}}}"#),
            OpDescription::NodeAdded {
                node: mention("a", "A"),
                note: None,
                lane: Some(lane("shop", "Shop")),
                group: None,
            },
        ),
        (
            format!(
                r#"{{"kind":"node_set","node":{node},"renamed_from":null,"note":{{"change":"kept"}},"lane":{{"change":"moved","from":{shop},"to":null}}}}"#
            ),
            OpDescription::NodeSet {
                node: mention("a", "A"),
                renamed_from: None,
                note: NoteChange::Kept,
                lane: LaneChange::Moved {
                    from: Some(lane("shop", "Shop")),
                    to: None,
                },
                group: GroupChange::Kept,
            },
        ),
    ] {
        assert_eq!(decode_op(&json).unwrap(), op, "{json}");
    }
}

#[test]
fn node_records_written_before_boards_had_lanes_still_read() {
    let node = r#""node":{"id":"a","label":"A"}"#;
    assert_eq!(
        decode_op(&format!(r#"{{"kind":"node_added",{node},"note":null}}"#)).unwrap(),
        OpDescription::NodeAdded {
            node: mention("a", "A"),
            note: None,
            lane: None,
            group: None,
        }
    );
    assert_eq!(
        decode_op(&format!(
            r#"{{"kind":"node_set",{node},"renamed_from":"B","note":{{"change":"kept"}}}}"#
        ))
        .unwrap(),
        OpDescription::NodeSet {
            node: mention("a", "A"),
            renamed_from: Some("B".into()),
            note: NoteChange::Kept,
            lane: LaneChange::Kept,
            group: GroupChange::Kept,
        }
    );
}
