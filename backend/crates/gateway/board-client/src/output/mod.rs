//! The text each command prints: plain lines for an agent to read, every id
//! visible.
//!
//! Each command's text is a function in a submodule of its own; the lines
//! they share are built here.

mod applied_text;
pub(crate) use applied_text::applied_text;

mod board_text;
pub(crate) use board_text::board_text;

mod changes_text;
pub(crate) use changes_text::changes_text;

mod created_text;
pub(crate) use created_text::created_text;

mod listing_text;
pub(crate) use listing_text::listing_text;

mod node_text;
pub(crate) use node_text::node_text;

#[cfg(test)]
mod testing;

/// The indent of a note under its node.
const NOTE_INDENT: &str = "    ";

/// `<id>  <label>`, and each line of the note indented below it.
fn push_node(text: &mut String, id: &str, label: &str, note: Option<&str>) {
    text.push_str(&format!("{id}  {label}\n"));
    if let Some(note) = note {
        for line in note.lines() {
            text.push_str(NOTE_INDENT);
            text.push_str(line);
            text.push('\n');
        }
    }
}

/// The line `show` prints when the user changed the board since the agent
/// last read its changes; `None` when there is nothing unread.
fn unread_line(unread: u32) -> Option<String> {
    let noun = match unread {
        0 => return None,
        1 => "change",
        _ => "changes",
    };
    Some(format!(
        "{unread} {noun} by the user since you last looked; run delta-board changes\n"
    ))
}

/// Two spaces and the label when there is one, then the end of the line.
fn push_label(text: &mut String, label: Option<&str>) {
    if let Some(label) = label {
        text.push_str("  ");
        text.push_str(label);
    }
    text.push('\n');
}
