//! Writing a board as the text of a board file.

use delta_model::{Board, Edge, Node};
use serde_json::Value;

use crate::parse::{FORMAT_VERSION, VERSION_KEY};

/// The text of the board file for `board`, in the one layout Delta writes:
/// two-space indent, one node or edge per line in board order, keys in a
/// fixed order, `note` and an edge's `label` omitted when absent, non-ASCII
/// written as is, and a trailing newline. An empty list is written as `[]`.
pub fn render(board: &Board) -> String {
    let lines: Vec<String> = board.nodes.iter().map(node_line).collect();
    let nodes = list("nodes", &lines);
    let lines: Vec<String> = board.edges.iter().map(edge_line).collect();
    let edges = list("edges", &lines);
    format!(
        "{{\n  {}: {FORMAT_VERSION},\n  \"id\": {},\n  \"title\": {},\n{nodes},\n{edges}\n}}\n",
        quote(VERSION_KEY),
        quote(board.id.as_str()),
        quote(&board.title),
    )
}

/// `"key": [` with one item per line, or `"key": []`, without a trailing
/// comma or newline.
fn list(key: &str, items: &[String]) -> String {
    if items.is_empty() {
        return format!("  \"{key}\": []");
    }
    let body: Vec<String> = items.iter().map(|item| format!("    {item}")).collect();
    format!("  \"{key}\": [\n{}\n  ]", body.join(",\n"))
}

fn node_line(node: &Node) -> String {
    let mut fields = vec![("id", node.id.as_str()), ("label", &node.label)];
    if let Some(note) = &node.note {
        fields.push(("note", note));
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
