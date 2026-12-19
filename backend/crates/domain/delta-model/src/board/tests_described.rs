//! [`Board::apply_described`]: what each operation is told to have done.

use super::*;

/// Hands out `t1`, `t2`, … in order.
struct CountingMint(usize);

impl IdMint for CountingMint {
    fn fresh_token(&mut self) -> String {
        self.0 += 1;
        format!("t{}", self.0)
    }
}

fn mention(id: &str, label: &str) -> NodeMention {
    NodeMention {
        id: id.into(),
        label: label.to_owned(),
    }
}

fn edge_mention(
    id: &str,
    from: (&str, &str),
    to: (&str, &str),
    label: Option<&str>,
) -> EdgeMention {
    EdgeMention {
        id: id.into(),
        from: mention(from.0, from.1),
        to: mention(to.0, to.1),
        label: label.map(str::to_owned),
    }
}

/// Nodes `api` (API, noted), `db` (Database); edge `e-1` api → db "reads".
fn sample() -> Board {
    Board {
        id: "b-1".into(),
        title: "Sample".to_owned(),
        nodes: vec![
            Node {
                id: "api".into(),
                label: "API".to_owned(),
                note: Some("public".to_owned()),
            },
            Node {
                id: "db".into(),
                label: "Database".to_owned(),
                note: None,
            },
        ],
        edges: vec![Edge {
            id: "e-1".into(),
            from: "api".into(),
            to: "db".into(),
            label: Some("reads".to_owned()),
        }],
    }
}

fn described(ops: &[BoardOp]) -> Vec<OpDescription> {
    let (_, applied, described) = sample().apply_described(ops, &mut CountingMint(0)).unwrap();
    assert_eq!(applied.len(), described.len());
    described
}

#[test]
fn each_kind_of_operation_is_described_with_its_labels() {
    let ops = [
        BoardOp::AddNode {
            id: Some("q".into()),
            label: "Queue".to_owned(),
            note: Some("jobs".to_owned()),
        },
        BoardOp::AddEdge {
            id: None,
            from: "api".into(),
            to: "q".into(),
            label: Some("enqueues".to_owned()),
        },
        BoardOp::SetNode {
            id: "api".into(),
            label: Some("API server".to_owned()),
            note: Some(None),
        },
        BoardOp::SetEdge {
            id: "e-1".into(),
            label: None,
        },
        BoardOp::RemoveEdge { id: "e-t1".into() },
        BoardOp::RemoveNode { id: "db".into() },
    ];
    assert_eq!(
        described(&ops),
        vec![
            OpDescription::NodeAdded {
                node: mention("q", "Queue"),
                note: Some("jobs".to_owned()),
            },
            OpDescription::EdgeAdded {
                edge: edge_mention("e-t1", ("api", "API"), ("q", "Queue"), Some("enqueues")),
            },
            OpDescription::NodeSet {
                node: mention("api", "API server"),
                renamed_from: Some("API".to_owned()),
                note: NoteChange::Cleared,
            },
            OpDescription::EdgeSet {
                edge: edge_mention("e-1", ("api", "API server"), ("db", "Database"), None),
                old_label: Some("reads".to_owned()),
            },
            OpDescription::EdgeRemoved {
                edge: edge_mention(
                    "e-t1",
                    ("api", "API server"),
                    ("q", "Queue"),
                    Some("enqueues")
                ),
            },
            OpDescription::NodeRemoved {
                node: mention("db", "Database"),
                edges: vec![edge_mention(
                    "e-1",
                    ("api", "API server"),
                    ("db", "Database"),
                    None
                )],
            },
        ]
    );
}

#[test]
fn a_set_that_changes_nothing_is_told_so() {
    let ops = [
        BoardOp::SetNode {
            id: "api".into(),
            label: Some("API".to_owned()),
            note: Some(Some("public".to_owned())),
        },
        BoardOp::SetNode {
            id: "db".into(),
            label: None,
            note: Some(Some("rows".to_owned())),
        },
    ];
    assert_eq!(
        described(&ops),
        vec![
            OpDescription::NodeSet {
                node: mention("api", "API"),
                renamed_from: None,
                note: NoteChange::Kept,
            },
            OpDescription::NodeSet {
                node: mention("db", "Database"),
                renamed_from: None,
                note: NoteChange::Set("rows".to_owned()),
            },
        ]
    );
}

/// A label changed twice in one batch is told step by step, not as the batch
/// left it.
#[test]
fn later_operations_of_a_batch_do_not_blur_earlier_ones() {
    let rename = |label: &str| BoardOp::SetNode {
        id: "db".into(),
        label: Some(label.to_owned()),
        note: None,
    };
    let renames: Vec<Option<String>> = described(&[rename("Store"), rename("Cache")])
        .into_iter()
        .map(|description| match description {
            OpDescription::NodeSet { renamed_from, .. } => renamed_from,
            other => panic!("expected a set, got {other:?}"),
        })
        .collect();
    assert_eq!(
        renames,
        vec![Some("Database".to_owned()), Some("Store".to_owned())]
    );
}

#[test]
fn apply_answers_what_apply_described_does() {
    let ops = [BoardOp::AddNode {
        id: None,
        label: "New".to_owned(),
        note: None,
    }];
    let (board, applied) = sample().apply(&ops, &mut CountingMint(0)).unwrap();
    let (described_board, described_applied, _) = sample()
        .apply_described(&ops, &mut CountingMint(0))
        .unwrap();
    assert_eq!(board, described_board);
    assert_eq!(applied, described_applied);
}
