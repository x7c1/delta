//! Reading a board from the text of a board file.

use delta_model::{Board, Edge, Group, Lane, Node};
use serde::Deserialize;
use serde_json::{Map, Value};

use crate::ParseError;

/// The format version this crate reads and writes, the value of the
/// `"delta-board"` key.
pub const FORMAT_VERSION: u64 = 1;

/// The key that holds the format version.
pub(crate) const VERSION_KEY: &str = "delta-board";

const BOARD_KEYS: &[&str] = &[
    VERSION_KEY,
    "id",
    "title",
    "groups",
    "lanes",
    "nodes",
    "edges",
];
const GROUP_KEYS: &[&str] = &["id", "label", "group"];
const LANE_KEYS: &[&str] = &["id", "label", "group"];
const NODE_KEYS: &[&str] = &["id", "label", "note", "lane", "group"];
const EDGE_KEYS: &[&str] = &["id", "from", "to", "label"];

/// The JSON twin of [`Board`]. Its keys match `BOARD_KEYS`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BoardRecord {
    #[serde(rename = "delta-board")]
    version: u64,
    id: String,
    title: String,
    /// Absent from the file of a board with no groups.
    #[serde(default)]
    groups: Vec<GroupRecord>,
    /// Absent from the file of a board with no lanes.
    #[serde(default)]
    lanes: Vec<LaneRecord>,
    nodes: Vec<NodeRecord>,
    edges: Vec<EdgeRecord>,
}

/// The JSON twin of [`Group`]. Its keys match `GROUP_KEYS`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GroupRecord {
    id: String,
    label: String,
    group: Option<String>,
}

/// The JSON twin of [`Lane`]. Its keys match `LANE_KEYS`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LaneRecord {
    id: String,
    label: String,
    group: Option<String>,
}

/// The JSON twin of [`Node`]. Its keys match `NODE_KEYS`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NodeRecord {
    id: String,
    label: String,
    note: Option<String>,
    lane: Option<String>,
    group: Option<String>,
}

/// The JSON twin of [`Edge`]. Its keys match `EDGE_KEYS`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EdgeRecord {
    id: String,
    from: String,
    to: String,
    label: Option<String>,
}

/// Reads a board from the text of a board file, in any JSON layout.
///
/// The checks run in this order, so the error says the most useful thing:
/// the text is JSON, it is an object, its format version is
/// [`FORMAT_VERSION`], it has no unknown keys, every value has the right
/// type, and the board obeys the model's rules ([`Board::validate`]).
pub fn parse(text: &str) -> Result<Board, ParseError> {
    let value: Value = serde_json::from_str(text).map_err(ParseError::InvalidJson)?;
    let Value::Object(object) = &value else {
        return Err(ParseError::NotAnObject);
    };
    match object.get(VERSION_KEY) {
        None => return Err(ParseError::MissingVersion),
        Some(version) if version.as_u64() == Some(FORMAT_VERSION) => {}
        Some(other) => {
            return Err(ParseError::UnsupportedVersion {
                found: other.clone(),
            })
        }
    }
    check_keys(object)?;

    // Decoded again from the text rather than from `value`, which has already
    // collapsed a key given twice into one.
    let record: BoardRecord = serde_json::from_str(text).map_err(ParseError::Malformed)?;
    let board = record.into_board();
    board.validate().map_err(ParseError::InvalidBoard)?;
    Ok(board)
}

/// Fails on the first key of the board, a group, a lane, a node or an edge that
/// this format version does not define. Values of the wrong type are left for the typed
/// decoding to report.
fn check_keys(board: &Map<String, Value>) -> Result<(), ParseError> {
    check_object_keys(board, BOARD_KEYS, || "board".to_owned())?;
    for (list, allowed) in [
        ("groups", GROUP_KEYS),
        ("lanes", LANE_KEYS),
        ("nodes", NODE_KEYS),
        ("edges", EDGE_KEYS),
    ] {
        let Some(Value::Array(items)) = board.get(list) else {
            continue;
        };
        for (index, item) in items.iter().enumerate() {
            if let Value::Object(object) = item {
                check_object_keys(object, allowed, || format!("{list}[{index}]"))?;
            }
        }
    }
    Ok(())
}

fn check_object_keys(
    object: &Map<String, Value>,
    allowed: &[&str],
    location: impl FnOnce() -> String,
) -> Result<(), ParseError> {
    match object.keys().find(|key| !allowed.contains(&key.as_str())) {
        Some(key) => Err(ParseError::UnknownKey {
            location: location(),
            key: key.clone(),
        }),
        None => Ok(()),
    }
}

impl BoardRecord {
    fn into_board(self) -> Board {
        let BoardRecord {
            version,
            id,
            title,
            groups,
            lanes,
            nodes,
            edges,
        } = self;
        debug_assert_eq!(version, FORMAT_VERSION, "checked before decoding");
        Board {
            id: id.into(),
            title,
            groups: groups
                .into_iter()
                .map(|group| Group {
                    id: group.id.into(),
                    label: group.label,
                    group: group.group.map(Into::into),
                })
                .collect(),
            lanes: lanes
                .into_iter()
                .map(|lane| Lane {
                    id: lane.id.into(),
                    label: lane.label,
                    group: lane.group.map(Into::into),
                })
                .collect(),
            nodes: nodes
                .into_iter()
                .map(|node| Node {
                    id: node.id.into(),
                    label: node.label,
                    note: node.note,
                    lane: node.lane.map(Into::into),
                    group: node.group.map(Into::into),
                })
                .collect(),
            edges: edges
                .into_iter()
                .map(|edge| Edge {
                    id: edge.id.into(),
                    from: edge.from.into(),
                    to: edge.to.into(),
                    label: edge.label,
                })
                .collect(),
        }
    }
}
