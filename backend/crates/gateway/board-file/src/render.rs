//! Writing a board as the text of a board file.

use delta_model::{Board, Edge, Group, Lane, Node};
use serde_json::Value;

use crate::parse::{FORMAT_VERSION, VERSION_KEY};

/// The text of the board file for `board`, in the one layout Delta writes:
/// two-space indent, one group, lane, node or edge per line in board order,
/// keys in a fixed order, a `group`, a node's `note` and `lane` and an edge's
/// `label` omitted when absent, non-ASCII written as is, and a trailing
/// newline. An empty list of nodes or edges is written as `[]`; `groups` and
/// `lanes` are omitted when empty.
pub fn render(board: &Board) -> String {
    let mut entries = vec![
        format!("  {}: {FORMAT_VERSION}", quote(VERSION_KEY)),
        format!("  \"id\": {}", quote(board.id.as_str())),
        format!("  \"title\": {}", quote(&board.title)),
    ];
    if !board.groups.is_empty() {
        entries.push(list("groups", &board.groups, group_line));
    }
    if !board.lanes.is_empty() {
        entries.push(list("lanes", &board.lanes, lane_line));
    }
    entries.push(list("nodes", &board.nodes, node_line));
    entries.push(list("edges", &board.edges, edge_line));
    format!("{{\n{}\n}}\n", entries.join(",\n"))
}

/// `"key": [` with one item per line, or `"key": []`, without a trailing
/// comma or newline.
fn list<T>(key: &str, items: &[T], line: impl Fn(&T) -> String) -> String {
    if items.is_empty() {
        return format!("  \"{key}\": []");
    }
    let body: Vec<String> = items
        .iter()
        .map(|item| format!("    {}", line(item)))
        .collect();
    format!("  \"{key}\": [\n{}\n  ]", body.join(",\n"))
}

fn group_line(group: &Group) -> String {
    let mut fields = vec![("id", group.id.as_str()), ("label", &group.label)];
    if let Some(outer) = &group.group {
        fields.push(("group", outer.as_str()));
    }
    object_line(&fields)
}

fn lane_line(lane: &Lane) -> String {
    let mut fields = vec![("id", lane.id.as_str()), ("label", &lane.label)];
    if let Some(group) = &lane.group {
        fields.push(("group", group.as_str()));
    }
    object_line(&fields)
}

fn node_line(node: &Node) -> String {
    let mut fields = vec![("id", node.id.as_str()), ("label", &node.label)];
    if let Some(note) = &node.note {
        fields.push(("note", note));
    }
    if let Some(lane) = &node.lane {
        fields.push(("lane", lane.as_str()));
    }
    if let Some(group) = &node.group {
        fields.push(("group", group.as_str()));
    }
    object_line(&fields)
}

fn edge_line(edge: &Edge) -> String {
    let mut fields = vec![
        ("id", edge.id.as_str()),
        ("from", edge.from.as_str()),
        ("to", edge.to.as_str()),
    ];
    if let Some(label) = &edge.label {
        fields.push(("label", label));
    }
    object_line(&fields)
}

/// `{"k": "v", "k2": "v2"}` on one line.
fn object_line(fields: &[(&str, &str)]) -> String {
    let body: Vec<String> = fields
        .iter()
        .map(|(key, value)| format!("{}: {}", quote(key), quote(value)))
        .collect();
    format!("{{{}}}", body.join(", "))
}

/// `text` as a JSON string literal. serde_json escapes only what JSON
/// requires (quotes, backslashes, control characters such as a note's line
/// breaks) and writes non-ASCII as is.
fn quote(text: &str) -> String {
    Value::String(text.to_owned()).to_string()
}
