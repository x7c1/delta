//! One change to a board, as an agent sends it.

use delta_model::{BoardOp, EdgeId, GroupId, LaneId, NodeId};
use serde::{Deserialize, Deserializer, Serialize};
use ts_rs::TS;

/// One change to a board, internally tagged by `op`:
///
/// - `{"op": "add-group", "id"?, "label", "before"?, "group"?}` adds a group,
///   directly in the group `group` when given, in front of its sibling group
///   `before`, or after its siblings when that is missing. With no `id`, one
///   is minted (`g-<token>`); give one when a later operation of the same
///   batch must name the group.
/// - `{"op": "set-group", "id", "label"?, "group"?}` changes a group's label
///   and/or the group it is directly in. A missing field is left as it is;
///   `"group": null` puts it in no group.
/// - `{"op": "remove-group", "id"}` removes a group. What was directly in it
///   moves to the group it was in, or to no group when it was in none.
/// - `{"op": "add-lane", "id"?, "label", "before"?, "group"?}` adds a lane, in
///   the group `group` when given, in front of its sibling `before`, or at the
///   right end of its siblings when that is missing. With no `id`, one is
///   minted (`l-<token>`); give one when a later operation of the same batch
///   must name the lane.
/// - `{"op": "set-lane", "id", "label"?, "before"?, "group"?}` changes a
///   lane's label, moves it in front of its sibling `before` and/or puts it in
///   a group. A missing field is left as it is; `"before": null` moves the lane
///   to the right end of its siblings, and `"group": null` puts it in no group.
///   A lane whose group changes goes to the right end of its new siblings
///   unless `before` names one of them.
/// - `{"op": "remove-lane", "id"}` removes a lane. Its nodes stay on the
///   board, in the group the lane was in, or in no container.
/// - `{"op": "add-node", "id"?, "label", "note"?, "lane"?, "group"?}` appends
///   a node, in the lane `lane` or directly in the group `group` when one is
///   given; giving both is refused. With no `id`, one is minted (`n-<token>`); give
///   one when a later operation of the same batch must name the node.
/// - `{"op": "set-node", "id", "label"?, "note"?, "lane"?, "group"?}` changes a
///   node's label, note and/or container. A missing field is left as it is;
///   `"note": null` clears the note. Putting the node in a lane takes it out of
///   its group and the other way round, and naming both is refused; a `null`
///   clears its own field only.
/// - `{"op": "remove-node", "id"}` removes a node and every edge touching it.
/// - `{"op": "add-edge", "id"?, "from", "to", "label"?}` appends an edge.
///   With no `id`, one is minted (`e-<token>`); give one to bring an edge
///   back under the id it had, as an undo of its removal does.
/// - `{"op": "set-edge", "id", "from"?, "to"?, "label"?}` moves an edge's
///   ends and/or changes its label, keeping its id. A missing field is left
///   as it is; `"label": null` clears the label.
/// - `{"op": "remove-edge", "id"}` removes an edge.
/// - `{"op": "set-board", "title"}` changes the board's title. The board's id
///   and path stay as they are.
///
/// A field an operation does not define is refused rather than ignored, so a
/// misspelled field cannot be silently dropped.
///
/// It serializes to the same form, with an absent field left out, so a client
/// sends exactly what it means: a `set-node` with no `note` leaves the note,
/// one with `"note": null` clears it, and likewise for its `lane` and
/// `group`, a `set-lane`'s `before` and `group`, a `set-group`'s `group` and a
/// `set-edge`'s `label`.
///
/// Wire twin of the domain [`BoardOp`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "op", rename_all = "kebab-case", deny_unknown_fields)]
#[ts(rename = "BoardOp")]
pub enum WireBoardOp {
    AddGroup {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        id: Option<String>,
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        before: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        group: Option<String>,
    },
    SetGroup {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        label: Option<String>,
        /// Missing: leave the group it is in. `null`: put it in no group. A
        /// string: put it in that group.
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(optional)]
        group: Option<Option<String>>,
    },
    RemoveGroup {
        id: String,
    },
    AddLane {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        id: Option<String>,
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        before: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        group: Option<String>,
    },
    SetLane {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        label: Option<String>,
        /// Missing: leave the lane where it is. `null`: move it to the right
        /// end of its siblings. A string: move it in front of that sibling.
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(optional)]
        before: Option<Option<String>>,
        /// Missing: leave the group. `null`: put the lane in no group. A
        /// string: put it in that group.
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(optional)]
        group: Option<Option<String>>,
    },
    RemoveLane {
        id: String,
    },
    AddNode {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        id: Option<String>,
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        note: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        lane: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        group: Option<String>,
    },
    SetNode {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        label: Option<String>,
        /// Missing: leave the note. `null`: clear it. A string: replace it.
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(optional)]
        note: Option<Option<String>>,
        /// Missing: leave the lane. `null`: take the node out of its lane. A
        /// string: move it to that lane, out of the group it is in.
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(optional)]
        lane: Option<Option<String>>,
        /// Missing: leave the group. `null`: take the node out of the group it
        /// is directly in. A string: move it to that group, out of its lane.
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(optional)]
        group: Option<Option<String>>,
    },
    RemoveNode {
        id: String,
    },
    AddEdge {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        id: Option<String>,
        from: String,
        to: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        label: Option<String>,
    },
    SetEdge {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        from: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        to: Option<String>,
        /// Missing: leave the label. `null`: clear it. A string: replace it.
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(optional)]
        label: Option<Option<String>>,
    },
    RemoveEdge {
        id: String,
    },
    SetBoard {
        title: String,
    },
}

/// A field that was given, as `Some`, so that `null` (`Some(None)`) stays
/// distinct from a missing field (`None`, from `#[serde(default)]`).
fn present<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(deserializer).map(Some)
}

impl From<WireBoardOp> for BoardOp {
    fn from(op: WireBoardOp) -> Self {
        match op {
            WireBoardOp::AddGroup {
                id,
                label,
                before,
                group,
            } => BoardOp::AddGroup {
                id: id.map(GroupId::from),
                label,
                before: before.map(GroupId::from),
                group: group.map(GroupId::from),
            },
            WireBoardOp::SetGroup { id, label, group } => BoardOp::SetGroup {
                id: id.into(),
                label,
                group: group.map(|group| group.map(GroupId::from)),
            },
            WireBoardOp::RemoveGroup { id } => BoardOp::RemoveGroup { id: id.into() },
            WireBoardOp::AddLane {
                id,
                label,
                before,
                group,
            } => BoardOp::AddLane {
                id: id.map(LaneId::from),
                label,
                before: before.map(LaneId::from),
                group: group.map(GroupId::from),
            },
            WireBoardOp::SetLane {
                id,
                label,
                before,
                group,
            } => BoardOp::SetLane {
                id: id.into(),
                label,
                before: before.map(|before| before.map(LaneId::from)),
                group: group.map(|group| group.map(GroupId::from)),
            },
            WireBoardOp::RemoveLane { id } => BoardOp::RemoveLane { id: id.into() },
            WireBoardOp::AddNode {
                id,
                label,
                note,
                lane,
                group,
            } => BoardOp::AddNode {
                id: id.map(NodeId::from),
                label,
                note,
                lane: lane.map(LaneId::from),
                group: group.map(GroupId::from),
            },
            WireBoardOp::SetNode {
                id,
                label,
                note,
                lane,
                group,
            } => BoardOp::SetNode {
                id: id.into(),
                label,
                note,
                lane: lane.map(|lane| lane.map(LaneId::from)),
                group: group.map(|group| group.map(GroupId::from)),
            },
            WireBoardOp::RemoveNode { id } => BoardOp::RemoveNode { id: id.into() },
            WireBoardOp::AddEdge {
                id,
                from,
                to,
                label,
            } => BoardOp::AddEdge {
                id: id.map(EdgeId::from),
                from: from.into(),
                to: to.into(),
                label,
            },
            WireBoardOp::SetEdge {
                id,
                from,
                to,
                label,
            } => BoardOp::SetEdge {
                id: EdgeId::from(id),
                from: from.map(NodeId::from),
                to: to.map(NodeId::from),
                label,
            },
            WireBoardOp::RemoveEdge { id } => BoardOp::RemoveEdge { id: id.into() },
            WireBoardOp::SetBoard { title } => BoardOp::SetBoard { title },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn op(json: &str) -> BoardOp {
        serde_json::from_str::<WireBoardOp>(json).unwrap().into()
    }

    #[test]
    fn every_operation_reads_into_its_domain_twin() {
        assert_eq!(
            op(r#"{"op":"add-group","id":"subnet","label":"Subnet","group":"vpc"}"#),
            BoardOp::AddGroup {
                id: Some("subnet".into()),
                label: "Subnet".to_owned(),
                before: None,
                group: Some("vpc".into()),
            },
        );
        assert_eq!(
            op(r#"{"op":"add-group","label":"Edge","before":"subnet","group":"vpc"}"#),
            BoardOp::AddGroup {
                id: None,
                label: "Edge".to_owned(),
                before: Some("subnet".into()),
                group: Some("vpc".into()),
            },
        );
        assert_eq!(
            op(r#"{"op":"remove-group","id":"subnet"}"#),
            BoardOp::RemoveGroup {
                id: "subnet".into()
            },
        );
        assert_eq!(
            op(r#"{"op":"add-lane","id":"shop","label":"Shop","before":"l-1"}"#),
            BoardOp::AddLane {
                id: Some("shop".into()),
                label: "Shop".to_owned(),
                before: Some("l-1".into()),
                group: None,
            },
        );
        assert_eq!(
            op(r#"{"op":"remove-lane","id":"shop"}"#),
            BoardOp::RemoveLane { id: "shop".into() },
        );
        assert_eq!(
            op(r#"{"op":"add-node","label":"Order"}"#),
            BoardOp::AddNode {
                id: None,
                label: "Order".to_owned(),
                note: None,
                lane: None,
                group: None,
            },
        );
        assert_eq!(
            op(r#"{"op":"add-node","id":"order","label":"Order","note":"n"}"#),
            BoardOp::AddNode {
                id: Some("order".into()),
                label: "Order".to_owned(),
                note: Some("n".to_owned()),
                lane: None,
                group: None,
            },
        );
        assert_eq!(
            op(r#"{"op":"remove-node","id":"order"}"#),
            BoardOp::RemoveNode { id: "order".into() },
        );
        assert_eq!(
            op(r#"{"op":"add-edge","from":"a","to":"b","label":"buys"}"#),
            BoardOp::AddEdge {
                id: None,
                from: "a".into(),
                to: "b".into(),
                label: Some("buys".to_owned()),
            },
        );
        assert_eq!(
            op(r#"{"op":"add-edge","id":"e-1","from":"a","to":"b"}"#),
            BoardOp::AddEdge {
                id: Some("e-1".into()),
                from: "a".into(),
                to: "b".into(),
                label: None,
            },
        );
        assert_eq!(
            op(r#"{"op":"remove-edge","id":"e-1"}"#),
            BoardOp::RemoveEdge { id: "e-1".into() },
        );
        assert_eq!(
            op(r#"{"op":"set-board","title":"Checkout"}"#),
            BoardOp::SetBoard {
                title: "Checkout".to_owned(),
            },
        );
    }

    #[test]
    fn set_node_tells_a_missing_note_from_a_null_one() {
        assert_eq!(
            op(r#"{"op":"set-node","id":"a","label":"A"}"#),
            BoardOp::SetNode {
                id: "a".into(),
                label: Some("A".to_owned()),
                note: None,
                lane: None,
                group: None,
            },
        );
        assert_eq!(
            op(r#"{"op":"set-node","id":"a","note":null}"#),
            BoardOp::SetNode {
                id: "a".into(),
                label: None,
                note: Some(None),
                lane: None,
                group: None,
            },
        );
        assert_eq!(
            op(r#"{"op":"set-node","id":"a","note":"text"}"#),
            BoardOp::SetNode {
                id: "a".into(),
                label: None,
                note: Some(Some("text".to_owned())),
                lane: None,
                group: None,
            },
        );
    }

    #[test]
    fn a_missing_lane_or_before_is_told_from_a_null_one() {
        for (json, lane) in [
            ("", None),
            (r#","lane":null"#, Some(None)),
            (r#","lane":"shop""#, Some(Some("shop".into()))),
        ] {
            assert_eq!(
                op(&format!(r#"{{"op":"set-node","id":"a"{json}}}"#)),
                BoardOp::SetNode {
                    id: "a".into(),
                    label: None,
                    note: None,
                    lane,
                    group: None,
                },
                "{json}"
            );
        }
        for (json, before) in [
            ("", None),
            (r#","before":null"#, Some(None)),
            (r#","before":"shop""#, Some(Some("shop".into()))),
        ] {
            assert_eq!(
                op(&format!(r#"{{"op":"set-lane","id":"l-1"{json}}}"#)),
                BoardOp::SetLane {
                    id: "l-1".into(),
                    label: None,
                    before,
                    group: None,
                },
                "{json}"
            );
        }
    }

    #[test]
    fn a_missing_group_is_told_from_a_null_one() {
        for (json, group) in [
            ("", None),
            (r#","group":null"#, Some(None)),
            (r#","group":"vpc""#, Some(Some(GroupId::from("vpc")))),
        ] {
            assert_eq!(
                op(&format!(r#"{{"op":"set-group","id":"x"{json}}}"#)),
                BoardOp::SetGroup {
                    id: "x".into(),
                    label: None,
                    group: group.clone(),
                },
                "{json}"
            );
            assert_eq!(
                op(&format!(r#"{{"op":"set-lane","id":"x"{json}}}"#)),
                BoardOp::SetLane {
                    id: "x".into(),
                    label: None,
                    before: None,
                    group: group.clone(),
                },
                "{json}"
            );
            assert_eq!(
                op(&format!(r#"{{"op":"set-node","id":"x"{json}}}"#)),
                BoardOp::SetNode {
                    id: "x".into(),
                    label: None,
                    note: None,
                    lane: None,
                    group,
                },
                "{json}"
            );
        }
    }

    #[test]
    fn set_edge_reads_each_combination_of_its_ends_and_label() {
        let ends = [
            ("", None, None),
            (r#","from":"a""#, Some("a"), None),
            (r#","to":"b""#, None, Some("b")),
            (r#","from":"a","to":"b""#, Some("a"), Some("b")),
        ];
        let labels = [
            ("", None),
            (r#","label":null"#, Some(None)),
            (r#","label":"x""#, Some(Some("x"))),
        ];
        for (ends_json, from, to) in ends {
            for (label_json, label) in labels {
                let json = format!(r#"{{"op":"set-edge","id":"e-1"{ends_json}{label_json}}}"#);
                assert_eq!(
                    op(&json),
                    BoardOp::SetEdge {
                        id: "e-1".into(),
                        from: from.map(NodeId::from),
                        to: to.map(NodeId::from),
                        label: label.map(|label| label.map(str::to_owned)),
                    },
                    "{json}"
                );
            }
        }
    }

    #[test]
    fn an_operation_serializes_to_the_form_it_reads_from() {
        for json in [
            serde_json::json!({ "op": "add-group", "label": "VPC" }),
            serde_json::json!({ "op": "add-group", "id": "subnet", "label": "Subnet", "group": "vpc" }),
            serde_json::json!({ "op": "set-group", "id": "subnet", "label": "Private" }),
            serde_json::json!({ "op": "set-group", "id": "subnet", "group": null }),
            serde_json::json!({ "op": "set-group", "id": "subnet", "group": "vpc" }),
            serde_json::json!({ "op": "remove-group", "id": "vpc" }),
            serde_json::json!({ "op": "add-lane", "label": "Shop", "group": "vpc" }),
            serde_json::json!({ "op": "set-lane", "id": "shop", "group": null }),
            serde_json::json!({ "op": "set-lane", "id": "shop", "group": "vpc" }),
            serde_json::json!({ "op": "add-node", "label": "A", "group": "vpc" }),
            serde_json::json!({ "op": "set-node", "id": "a", "lane": null, "group": "vpc" }),
            serde_json::json!({ "op": "set-node", "id": "a", "group": null }),
            serde_json::json!({ "op": "add-lane", "label": "Shop" }),
            serde_json::json!({ "op": "add-lane", "id": "shop", "label": "Shop", "before": "l-1" }),
            serde_json::json!({ "op": "set-lane", "id": "shop", "label": "Store" }),
            serde_json::json!({ "op": "set-lane", "id": "shop", "before": null }),
            serde_json::json!({ "op": "set-lane", "id": "shop", "before": "l-1" }),
            serde_json::json!({ "op": "remove-lane", "id": "shop" }),
            serde_json::json!({ "op": "add-node", "label": "A", "lane": "shop" }),
            serde_json::json!({ "op": "set-node", "id": "a", "lane": null }),
            serde_json::json!({ "op": "set-node", "id": "a", "lane": "shop" }),
            serde_json::json!({ "op": "add-node", "label": "A" }),
            serde_json::json!({ "op": "add-node", "id": "a", "label": "A", "note": "n" }),
            serde_json::json!({ "op": "set-node", "id": "a", "label": "A" }),
            serde_json::json!({ "op": "set-node", "id": "a", "note": null }),
            serde_json::json!({ "op": "set-node", "id": "a", "note": "n" }),
            serde_json::json!({ "op": "remove-node", "id": "a" }),
            serde_json::json!({ "op": "add-edge", "from": "a", "to": "b" }),
            serde_json::json!({ "op": "add-edge", "id": "e-1", "from": "a", "to": "b", "label": "x" }),
            serde_json::json!({ "op": "set-edge", "id": "e-1", "label": null }),
            serde_json::json!({ "op": "set-edge", "id": "e-1", "label": "x" }),
            serde_json::json!({ "op": "set-edge", "id": "e-1", "from": "a", "to": "b" }),
            serde_json::json!({ "op": "set-edge", "id": "e-1" }),
            serde_json::json!({ "op": "remove-edge", "id": "e-1" }),
            serde_json::json!({ "op": "set-board", "title": "Checkout" }),
        ] {
            let op: WireBoardOp = serde_json::from_value(json.clone()).unwrap();
            assert_eq!(serde_json::to_value(&op).unwrap(), json);
        }
    }

    #[test]
    fn an_unknown_field_or_operation_is_refused() {
        assert!(serde_json::from_str::<WireBoardOp>(
            r#"{"op":"add-node","label":"A","colour":"red"}"#
        )
        .is_err());
        assert!(
            serde_json::from_str::<WireBoardOp>(r#"{"op":"remove-edge","id":"e","from":"a"}"#)
                .is_err()
        );
        assert!(serde_json::from_str::<WireBoardOp>(
            r#"{"op":"add-edge","id":"e-1","from":"a","to":"b","colour":"red"}"#
        )
        .is_err());
        assert!(serde_json::from_str::<WireBoardOp>(r#"{"op":"rename-node","id":"a"}"#).is_err());
        assert!(serde_json::from_str::<WireBoardOp>(r#"{"op":"set-board"}"#).is_err());
        assert!(serde_json::from_str::<WireBoardOp>(
            r#"{"op":"set-board","title":"T","id":"b-1"}"#
        )
        .is_err());
    }
}
