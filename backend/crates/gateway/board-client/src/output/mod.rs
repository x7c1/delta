//! The text each command prints: plain lines for an agent to read, every id
//! visible.
//!
//! Each command's text is a function in a submodule of its own; the lines
//! they share are built here.

use delta_wire::board_api::{WireBoardNode, FIRST_READ_BOARD_CHANGES};

mod applied_text;
pub(crate) use applied_text::applied_text;

mod board_text;
pub(crate) use board_text::board_text;

mod changes_text;
pub(crate) use changes_text::changes_text;

mod created_text;
pub(crate) use created_text::created_text;

mod deleted_text;
pub(crate) use deleted_text::deleted_text;

mod comment_threads_text;
pub(crate) use comment_threads_text::comment_threads_text;

mod comment_thread_text;
pub(crate) use comment_thread_text::{comment_thread_text, replied_text, started_text};

mod listing_text;
pub(crate) use listing_text::listing_text;

mod node_text;
pub(crate) use node_text::node_text;

#[cfg(test)]
mod testing;

/// The indent of a note under its node.
const NOTE_INDENT: &str = "    ";

/// `<id>  <label>`, then `  [lane <lane>]` and `  [group <group>]` for each
/// given, and each line of the note indented below it. `lane` and `group` are
/// how the caller names the lane and the group the node is in.
fn push_node(text: &mut String, node: &WireBoardNode, lane: Option<&str>, group: Option<&str>) {
    text.push_str(&format!("{}  {}", node.id, node.label));
    if let Some(lane) = lane {
        text.push_str(&format!("  [lane {lane}]"));
    }
    push_group(text, group);
    text.push('\n');
    if let Some(note) = &node.note {
        for line in note.lines() {
            text.push_str(NOTE_INDENT);
            text.push_str(line);
            text.push('\n');
        }
    }
}

/// `  [group <group>]` when there is a group.
fn push_group(text: &mut String, group: Option<&str>) {
    if let Some(group) = group {
        text.push_str(&format!("  [group {group}]"));
    }
}

/// What `show` tells the agent before the board: how many changes the user
/// made since it last read them, and how many comment threads await its
/// reply.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Notices {
    pub unread_changes: u32,
    pub awaiting_replies: u32,
}

impl Notices {
    /// The lines `show` prints, one for each count that is not zero.
    fn lines(&self) -> String {
        let mut text = String::new();
        let unread = self.unread_changes;
        if unread > 0 {
            let noun = if unread == 1 { "change" } else { "changes" };
            // The server stops counting one past what a first `changes`
            // prints, so a count above that reads as "that many and more".
            let count = if unread as usize > FIRST_READ_BOARD_CHANGES {
                format!("{FIRST_READ_BOARD_CHANGES}+")
            } else {
                unread.to_string()
            };
            text.push_str(&format!(
                "{count} {noun} by the user since you last looked; run delta-board changes\n"
            ));
        }
        let awaiting = self.awaiting_replies;
        if awaiting > 0 {
            let (noun, verb) = if awaiting == 1 {
                ("thread", "awaits")
            } else {
                ("threads", "await")
            };
            text.push_str(&format!(
                "{awaiting} comment {noun} {verb} your reply; run delta-board comments\n"
            ));
        }
        text
    }
}

/// Two spaces and the label when there is one, then the end of the line.
fn push_label(text: &mut String, label: Option<&str>) {
    if let Some(label) = label {
        text.push_str("  ");
        text.push_str(label);
    }
    text.push('\n');
}
