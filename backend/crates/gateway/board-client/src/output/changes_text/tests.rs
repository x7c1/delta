use delta_wire::board_api::{
    WireBoardChange, WireBoardChangeOp, WireBoardChangesResponse, WireEdgeMention, WireGroupChange,
    WireGroupMention, WireLaneChange, WireLaneMention, WireLaneMove, WireNodeMention,
    WireNoteChange,
};
use delta_wire::WireBoardChangeAuthor;

use super::changes_text;

fn node(id: &str, label: &str) -> WireNodeMention {
    WireNodeMention {
        id: id.into(),
        label: label.into(),
    }
}

fn edge(id: &str, from: (&str, &str), to: (&str, &str), label: Option<&str>) -> WireEdgeMention {
    WireEdgeMention {
        id: id.into(),
        from: node(from.0, from.1),
        to: node(to.0, to.1),
        label: label.map(Into::into),
    }
}

fn by(author: WireBoardChangeAuthor, op: WireBoardChangeOp) -> WireBoardChange {
    WireBoardChange {
        author,
        recorded_at: "2026-12-19T00:00:00Z".into(),
        op,
    }
}

fn person(op: WireBoardChangeOp) -> WireBoardChange {
    by(WireBoardChangeAuthor::Person, op)
}

fn text_of(changes: Vec<WireBoardChange>) -> String {
    changes_text(
        &WireBoardChangesResponse {
            changes,
            truncated: false,
        },
        false,
    )
}

#[test]
fn each_kind_of_operation_reads_without_the_board() {
    let api = node("n-1a2b", "API server");
    let changes = vec![
        person(WireBoardChangeOp::NodeAdded {
            node: node("n-1a2b", "API"),
            note: None,
            lane: None,
            group: None,
        }),
        person(WireBoardChangeOp::NodeAdded {
            node: node("n-9", "Queue"),
            note: Some("jobs\nand events".into()),
            lane: None,
            group: None,
        }),
        person(WireBoardChangeOp::NodeSet {
            node: api.clone(),
            renamed_from: Some("API".into()),
            note: WireNoteChange::Kept,
            lane: WireLaneChange::Kept,
            group: WireGroupChange::Kept,
        }),
        person(WireBoardChangeOp::NodeSet {
            node: api.clone(),
            renamed_from: Some("API".into()),
            note: WireNoteChange::Set {
                text: "public".into(),
            },
            lane: WireLaneChange::Kept,
            group: WireGroupChange::Kept,
        }),
        person(WireBoardChangeOp::NodeSet {
            node: api.clone(),
            renamed_from: None,
            note: WireNoteChange::Set {
                text: "public".into(),
            },
            lane: WireLaneChange::Kept,
            group: WireGroupChange::Kept,
        }),
        person(WireBoardChangeOp::NodeSet {
            node: api.clone(),
            renamed_from: None,
            note: WireNoteChange::Cleared,
            lane: WireLaneChange::Kept,
            group: WireGroupChange::Kept,
        }),
        person(WireBoardChangeOp::NodeSet {
            node: api,
            renamed_from: None,
            note: WireNoteChange::Kept,
            lane: WireLaneChange::Kept,
            group: WireGroupChange::Kept,
        }),
        person(WireBoardChangeOp::NodeRemoved {
            node: node("n-3c4d", "Cache"),
            edges: vec![edge(
                "e-5e6f",
                ("n-3c4d", "Cache"),
                ("n-db", "Database"),
                None,
            )],
        }),
        person(WireBoardChangeOp::NodeRemoved {
            node: node("n-3c4d", "Cache"),
            edges: vec![
                edge("e-1", ("n-1a2b", "API"), ("n-3c4d", "Cache"), Some("reads")),
                edge("e-2", ("n-3c4d", "Cache"), ("n-3c4d", "Cache"), None),
            ],
        }),
        person(WireBoardChangeOp::NodeRemoved {
            node: node("n-x", "Lonely"),
            edges: vec![],
        }),
        person(WireBoardChangeOp::EdgeAdded {
            edge: edge(
                "e-7a8b",
                ("n-1a2b", "API"),
                ("n-9", "Queue"),
                Some("enqueues"),
            ),
        }),
        person(WireBoardChangeOp::EdgeAdded {
            edge: edge("e-7a8c", ("n-1a2b", "API"), ("n-9", "Queue"), None),
        }),
        person(WireBoardChangeOp::EdgeSet {
            edge: edge("e-7a8b", ("n-1a2b", "API"), ("n-9", "Queue"), Some("puts")),
            old_label: Some("enqueues".into()),
            old_from: None,
            old_to: None,
        }),
        person(WireBoardChangeOp::EdgeSet {
            edge: edge("e-7a8c", ("n-1a2b", "API"), ("n-9", "Queue"), Some("polls")),
            old_label: None,
            old_from: None,
            old_to: None,
        }),
        person(WireBoardChangeOp::EdgeSet {
            edge: edge("e-7a8b", ("n-1a2b", "API"), ("n-9", "Queue"), None),
            old_label: Some("puts".into()),
            old_from: None,
            old_to: None,
        }),
        person(WireBoardChangeOp::EdgeRemoved {
            edge: edge("e-7a8c", ("n-1a2b", "API"), ("n-9", "Queue"), Some("polls")),
        }),
        person(WireBoardChangeOp::BoardSet {
            title: "Checkout".into(),
            renamed_from: Some("Sample".into()),
        }),
        person(WireBoardChangeOp::BoardSet {
            title: "Checkout".into(),
            renamed_from: None,
        }),
    ];
    assert_eq!(
        text_of(changes),
        "person  added node n-1a2b \"API\"\n\
         person  added node n-9 \"Queue\" with note \"jobs\\nand events\"\n\
         person  renamed node n-1a2b \"API\" -> \"API server\"\n\
         person  renamed node n-1a2b \"API\" -> \"API server\" and set its note to \"public\"\n\
         person  set the note of node n-1a2b \"API server\" to \"public\"\n\
         person  cleared the note of node n-1a2b \"API server\"\n\
         person  set node n-1a2b \"API server\" without changing it\n\
         person  removed node n-3c4d \"Cache\" (and edge e-5e6f to \"Database\")\n\
         person  removed node n-3c4d \"Cache\" (and edges e-1 from \"API\", e-2 to itself)\n\
         person  removed node n-x \"Lonely\"\n\
         person  added edge e-7a8b \"API\" -> \"Queue\" \"enqueues\"\n\
         person  added edge e-7a8c \"API\" -> \"Queue\"\n\
         person  labeled edge e-7a8b \"API\" -> \"Queue\" \"puts\" (was \"enqueues\")\n\
         person  labeled edge e-7a8c \"API\" -> \"Queue\" \"polls\"\n\
         person  cleared the label of edge e-7a8b \"API\" -> \"Queue\" (was \"puts\")\n\
         person  removed edge e-7a8c \"API\" -> \"Queue\" \"polls\"\n\
         person  retitled the board \"Sample\" -> \"Checkout\"\n\
         person  set the board's title \"Checkout\" without changing it\n"
    );
}

#[test]
fn each_lane_operation_reads_without_the_board() {
    let lane = |id: &str, label: &str| WireLaneMention {
        id: id.into(),
        label: label.into(),
    };
    let set = |renamed_from: Option<&str>, moved| {
        person(WireBoardChangeOp::LaneSet {
            lane: lane("l-1", "Shop"),
            renamed_from: renamed_from.map(Into::into),
            moved,
            group: WireGroupChange::Kept,
        })
    };
    let before_depot = || WireLaneMove::Before {
        lane: lane("l-2", "Depot"),
    };
    let removed = |nodes| {
        person(WireBoardChangeOp::LaneRemoved {
            lane: lane("l-1", "Shop"),
            nodes,
            group: None,
        })
    };
    let changes = vec![
        person(WireBoardChangeOp::LaneAdded {
            lane: lane("l-1", "Shop"),
            before: None,
            group: None,
        }),
        person(WireBoardChangeOp::LaneAdded {
            lane: lane("l-1", "Shop"),
            before: Some(lane("l-2", "Depot")),
            group: None,
        }),
        set(Some("Store"), WireLaneMove::Kept),
        set(None, before_depot()),
        set(None, WireLaneMove::ToRightEnd),
        set(Some("Store"), before_depot()),
        set(None, WireLaneMove::Kept),
        removed(vec![]),
        removed(vec![node("n-1", "Pack")]),
        removed(vec![node("n-1", "Pack"), node("n-2", "Ship")]),
    ];
    assert_eq!(
        text_of(changes),
        "person  added lane l-1 \"Shop\"\n\
         person  added lane l-1 \"Shop\" before lane \"Depot\"\n\
         person  renamed lane l-1 \"Store\" -> \"Shop\"\n\
         person  moved lane l-1 \"Shop\" before lane \"Depot\"\n\
         person  moved lane l-1 \"Shop\" to the right end\n\
         person  renamed lane l-1 \"Store\" -> \"Shop\" and moved it before lane \"Depot\"\n\
         person  set lane l-1 \"Shop\" without changing it\n\
         person  removed lane l-1 \"Shop\"\n\
         person  removed lane l-1 \"Shop\" (leaving node n-1 \"Pack\" in no lane)\n\
         person  removed lane l-1 \"Shop\" (leaving nodes n-1 \"Pack\", n-2 \"Ship\" in no lane)\n"
    );
}

#[test]
fn a_nodes_change_of_lane_reads_as_one_line_with_its_other_changes() {
    let lane = |label: &str| {
        Some(WireLaneMention {
            id: "l-1".into(),
            label: label.into(),
        })
    };
    let set = |renamed_from: Option<&str>, note, from, to| {
        person(WireBoardChangeOp::NodeSet {
            node: node("n-1a2b", "Pack"),
            renamed_from: renamed_from.map(Into::into),
            note,
            lane: WireLaneChange::Moved { from, to },
            group: WireGroupChange::Kept,
        })
    };
    let changes = vec![
        person(WireBoardChangeOp::NodeAdded {
            node: node("n-1a2b", "Pack"),
            note: Some("boxes".into()),
            lane: lane("Shop"),
            group: None,
        }),
        set(None, WireNoteChange::Kept, lane("Shop"), lane("Warehouse")),
        set(None, WireNoteChange::Kept, None, lane("Shop")),
        set(None, WireNoteChange::Kept, lane("Shop"), None),
        set(None, WireNoteChange::Cleared, lane("Shop"), None),
        set(Some("Wrap"), WireNoteChange::Kept, None, lane("Shop")),
        set(
            Some("Wrap"),
            WireNoteChange::Set {
                text: "boxes".into(),
            },
            lane("Shop"),
            lane("Warehouse"),
        ),
    ];
    assert_eq!(
        text_of(changes),
        "person  added node n-1a2b \"Pack\" in lane \"Shop\" with note \"boxes\"\n\
         person  moved node n-1a2b \"Pack\" from lane \"Shop\" to lane \"Warehouse\"\n\
         person  moved node n-1a2b \"Pack\" to lane \"Shop\"\n\
         person  moved node n-1a2b \"Pack\" out of lane \"Shop\"\n\
         person  moved node n-1a2b \"Pack\" out of lane \"Shop\" and cleared its note\n\
         person  renamed node n-1a2b \"Wrap\" -> \"Pack\" and moved it to lane \"Shop\"\n\
         person  renamed node n-1a2b \"Wrap\" -> \"Pack\", moved it from lane \"Shop\" to lane \"Warehouse\" and set its note to \"boxes\"\n"
    );
}

fn group(id: &str, label: &str) -> WireGroupMention {
    WireGroupMention {
        id: id.into(),
        label: label.into(),
    }
}

/// The change from the group labelled `from` to the one labelled `to`.
fn group_moved(from: Option<&str>, to: Option<&str>) -> WireGroupChange {
    WireGroupChange::Moved {
        from: from.map(|label| group("g-from", label)),
        to: to.map(|label| group("g-to", label)),
    }
}

#[test]
fn each_group_operation_reads_without_the_board() {
    let subnet = || group("g-1a2b", "private subnets");
    let set = |renamed_from: Option<&str>, outer| {
        person(WireBoardChangeOp::GroupSet {
            group: subnet(),
            renamed_from: renamed_from.map(Into::into),
            outer,
        })
    };
    let lane = |id: &str, label: &str| WireLaneMention {
        id: id.into(),
        label: label.into(),
    };
    let removed = |nodes, lanes, groups, outer: Option<&str>| {
        person(WireBoardChangeOp::GroupRemoved {
            group: subnet(),
            nodes,
            lanes,
            groups,
            outer: outer.map(|label| group("g-vpc", label)),
        })
    };
    let changes = vec![
        person(WireBoardChangeOp::GroupAdded {
            group: subnet(),
            outer: None,
        }),
        person(WireBoardChangeOp::GroupAdded {
            group: subnet(),
            outer: Some(group("g-vpc", "VPC")),
        }),
        set(Some("subnets"), WireGroupChange::Kept),
        set(None, group_moved(Some("VPC"), Some("Region"))),
        set(None, group_moved(None, Some("VPC"))),
        set(None, group_moved(Some("VPC"), None)),
        set(Some("subnets"), group_moved(None, Some("VPC"))),
        set(None, WireGroupChange::Kept),
        removed(vec![], vec![], vec![], Some("VPC")),
        removed(vec![node("n-1", "API")], vec![], vec![], None),
        removed(
            vec![node("n-1", "API"), node("n-2", "Queue")],
            vec![lane("l-1", "Shop")],
            vec![group("g-3", "Rack")],
            Some("VPC"),
        ),
    ];
    assert_eq!(
        text_of(changes),
        "person  added group g-1a2b \"private subnets\"\n\
         person  added group g-1a2b \"private subnets\" in group \"VPC\"\n\
         person  renamed group g-1a2b \"subnets\" -> \"private subnets\"\n\
         person  moved group g-1a2b \"private subnets\" from group \"VPC\" to group \"Region\"\n\
         person  moved group g-1a2b \"private subnets\" to group \"VPC\"\n\
         person  moved group g-1a2b \"private subnets\" out of group \"VPC\"\n\
         person  renamed group g-1a2b \"subnets\" -> \"private subnets\" and moved it to group \"VPC\"\n\
         person  set group g-1a2b \"private subnets\" without changing it\n\
         person  removed group g-1a2b \"private subnets\"\n\
         person  removed group g-1a2b \"private subnets\" (leaving node n-1 \"API\" in no group)\n\
         person  removed group g-1a2b \"private subnets\" (leaving nodes n-1 \"API\", n-2 \"Queue\", lane l-1 \"Shop\" and group g-3 \"Rack\" in group \"VPC\")\n"
    );
}

#[test]
fn a_lane_in_a_group_reads_with_that_group() {
    let lane = |id: &str, label: &str| WireLaneMention {
        id: id.into(),
        label: label.into(),
    };
    let before_depot = || WireLaneMove::Before {
        lane: lane("l-2", "Depot"),
    };
    let set = |renamed_from: Option<&str>, moved, group| {
        person(WireBoardChangeOp::LaneSet {
            lane: lane("l-1", "Shop"),
            renamed_from: renamed_from.map(Into::into),
            moved,
            group,
        })
    };
    let changes = vec![
        person(WireBoardChangeOp::LaneAdded {
            lane: lane("l-1", "Shop"),
            before: Some(lane("l-2", "Depot")),
            group: Some(group("g-1", "Store")),
        }),
        set(
            None,
            WireLaneMove::ToRightEnd,
            group_moved(None, Some("Store")),
        ),
        set(
            None,
            WireLaneMove::ToRightEnd,
            group_moved(Some("Store"), None),
        ),
        set(
            None,
            before_depot(),
            group_moved(Some("Store"), Some("Mall")),
        ),
        set(
            Some("Till"),
            before_depot(),
            group_moved(None, Some("Store")),
        ),
        person(WireBoardChangeOp::LaneRemoved {
            lane: lane("l-1", "Shop"),
            nodes: vec![node("n-1", "Pack")],
            group: Some(group("g-1", "Store")),
        }),
    ];
    assert_eq!(
        text_of(changes),
        "person  added lane l-1 \"Shop\" in group \"Store\" before lane \"Depot\"\n\
         person  moved lane l-1 \"Shop\" to group \"Store\"\n\
         person  moved lane l-1 \"Shop\" out of group \"Store\"\n\
         person  moved lane l-1 \"Shop\" from group \"Store\" to group \"Mall\" before lane \"Depot\"\n\
         person  renamed lane l-1 \"Till\" -> \"Shop\" and moved it to group \"Store\" before lane \"Depot\"\n\
         person  removed lane l-1 \"Shop\" (leaving node n-1 \"Pack\" in group \"Store\")\n"
    );
}

#[test]
fn a_node_that_goes_between_a_lane_and_a_group_reads_as_one_move() {
    let lane_moved = |from: Option<&str>, to: Option<&str>| {
        let lane = |label: &str| WireLaneMention {
            id: "l-1".into(),
            label: label.into(),
        };
        WireLaneChange::Moved {
            from: from.map(lane),
            to: to.map(lane),
        }
    };
    let set = |renamed_from: Option<&str>, note, lane, group| {
        person(WireBoardChangeOp::NodeSet {
            node: node("n-1a2b", "API"),
            renamed_from: renamed_from.map(Into::into),
            note,
            lane,
            group,
        })
    };
    let kept = || WireNoteChange::Kept;
    let changes = vec![
        person(WireBoardChangeOp::NodeAdded {
            node: node("n-1a2b", "API"),
            note: Some("public".into()),
            lane: None,
            group: Some(group("g-1", "VPC")),
        }),
        set(
            None,
            kept(),
            lane_moved(Some("Shop"), None),
            group_moved(None, Some("VPC")),
        ),
        set(
            None,
            kept(),
            lane_moved(None, Some("Shop")),
            group_moved(Some("VPC"), None),
        ),
        set(
            None,
            kept(),
            WireLaneChange::Kept,
            group_moved(Some("VPC"), Some("Region")),
        ),
        set(
            None,
            kept(),
            WireLaneChange::Kept,
            group_moved(Some("VPC"), None),
        ),
        set(
            Some("Server"),
            WireNoteChange::Cleared,
            WireLaneChange::Kept,
            group_moved(None, Some("VPC")),
        ),
    ];
    assert_eq!(
        text_of(changes),
        "person  added node n-1a2b \"API\" in group \"VPC\" with note \"public\"\n\
         person  moved node n-1a2b \"API\" from lane \"Shop\" to group \"VPC\"\n\
         person  moved node n-1a2b \"API\" from group \"VPC\" to lane \"Shop\"\n\
         person  moved node n-1a2b \"API\" from group \"VPC\" to group \"Region\"\n\
         person  moved node n-1a2b \"API\" out of group \"VPC\"\n\
         person  renamed node n-1a2b \"Server\" -> \"API\", moved it to group \"VPC\" and cleared its note\n"
    );
}

#[test]
fn a_moved_edge_reads_with_its_old_and_new_ends() {
    let changes = vec![
        person(WireBoardChangeOp::EdgeSet {
            edge: edge("e-1", ("n-1", "API"), ("n-3", "Cache"), Some("reads")),
            old_label: Some("reads".into()),
            old_from: None,
            old_to: Some(node("n-2", "Database")),
        }),
        person(WireBoardChangeOp::EdgeSet {
            edge: edge("e-1", ("n-3", "Cache"), ("n-1", "API"), None),
            old_label: Some("reads".into()),
            old_from: Some(node("n-1", "API")),
            old_to: Some(node("n-3", "Cache")),
        }),
        person(WireBoardChangeOp::EdgeSet {
            edge: edge("e-1", ("n-3", "Cache"), ("n-1", "API"), None),
            old_label: None,
            old_from: None,
            old_to: None,
        }),
    ];
    assert_eq!(
        text_of(changes),
        "person  moved edge e-1 \"API\" -> \"Cache\" \"reads\" (was \"API\" -> \"Database\" \"reads\")\n\
         person  moved edge e-1 \"Cache\" -> \"API\" (was \"API\" -> \"Cache\" \"reads\")\n\
         person  set edge e-1 \"Cache\" -> \"API\" without changing it\n"
    );
}

#[test]
fn the_agents_own_changes_are_marked_as_its_own() {
    let changes = vec![
        by(
            WireBoardChangeAuthor::Agent,
            WireBoardChangeOp::NodeAdded {
                node: node("n-1", "Mine"),
                note: None,
                lane: None,
                group: None,
            },
        ),
        person(WireBoardChangeOp::NodeAdded {
            node: node("n-2", "Theirs"),
            note: None,
            lane: None,
            group: None,
        }),
    ];
    assert_eq!(
        changes_text(
            &WireBoardChangesResponse {
                changes,
                truncated: true,
            },
            true,
        ),
        "older changes were left out; these are the newest\n\
         agent   added node n-1 \"Mine\"\n\
         person  added node n-2 \"Theirs\"\n"
    );
}

#[test]
fn nothing_new_is_said_in_one_line() {
    let none = WireBoardChangesResponse {
        changes: vec![],
        truncated: false,
    };
    assert_eq!(
        changes_text(&none, false),
        "no changes by the user since you last looked\n"
    );
    assert_eq!(
        changes_text(&none, true),
        "no changes since you last looked\n"
    );
}
