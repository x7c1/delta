use delta_wire::board_api::{WireCommentAuthor, WireCommentTarget, WireCommentThread};

use super::changes_text::{edge_text, group_text, lane_text, node_text};
use super::NOTE_INDENT;

/// `thread <board> <thread-id>`: the thread's id and what it is about, how
/// many earlier comments the server left out, if any, then each comment, oldest first, with who wrote it and when above its text,
/// then whether the thread awaits the agent's reply or the user resolved it.
pub(crate) fn comment_thread_text(thread: &WireCommentThread) -> String {
    let mut text = format!("thread {}  {}\n", thread.id, target_text(&thread.target));
    if let Some(earlier) = thread.earlier_comments {
        let noun = if earlier == 1 { "comment" } else { "comments" };
        text.push_str(&format!(
            "{earlier} earlier {noun} not shown; add --all to read from the start\n"
        ));
    }
    for comment in &thread.comments {
        text.push_str(&format!(
            "{}  {}\n",
            author_text(comment.author),
            comment.written_at
        ));
        for line in comment.body.lines() {
            text.push_str(NOTE_INDENT);
            text.push_str(line);
            text.push('\n');
        }
    }
    if thread.awaiting_reply {
        text.push_str("awaiting your reply\n");
    }
    if thread.resolved {
        text.push_str("resolved by the user\n");
    }
    text
}

/// How much of a comment [`written_text`] repeats, in characters.
const EXCERPT_MAX_CHARS: usize = 80;

/// `comment <board> …`: the thread started, and the comment written.
pub(crate) fn started_text(thread: &WireCommentThread, board_path: &str, body: &str) -> String {
    format!(
        "started thread {} on {}\n{}",
        thread.id,
        target_text(&thread.target),
        written_text(thread, board_path, body)
    )
}

/// `reply <board> …`: the thread replied in, and the comment written.
pub(crate) fn replied_text(thread: &WireCommentThread, board_path: &str, body: &str) -> String {
    format!(
        "replied in thread {} on {}\n{}",
        thread.id,
        target_text(&thread.target),
        written_text(thread, board_path, body)
    )
}

/// The lines that follow the thread a comment was written in: the board, by
/// its path from the session's working directory wherever the command ran,
/// and the comment's place in the thread, counted from 1, with its start on one
/// line.
///
/// The browser reads these lines, with the one naming the thread, out of the
/// recorded command's output to link the conversation to the thread (see
/// `boardCommentMarks.ts` in the web app); change them together.
fn written_text(thread: &WireCommentThread, board_path: &str, body: &str) -> String {
    // The agent's newest: a person's may already have followed it.
    let place = thread
        .comments
        .iter()
        .rposition(|comment| comment.author == WireCommentAuthor::Agent)
        .map_or(thread.comments.len(), |index| index + 1);
    format!("board: {board_path}\ncomment {place}: {}\n", excerpt(body))
}

/// The start of `body` on one line, its runs of whitespace made single spaces.
fn excerpt(body: &str) -> String {
    let line = body.split_whitespace().collect::<Vec<_>>().join(" ");
    match line.char_indices().nth(EXCERPT_MAX_CHARS) {
        Some((end, _)) => format!("{}…", line[..end].trim_end()),
        None => line,
    }
}

/// `node <id> "<label>"`, `lane <id> "<label>"`, `group <id> "<label>"` or `edge <id> "<from>" -> "<to>" ["<label>"]`.
pub(super) fn target_text(target: &WireCommentTarget) -> String {
    match target {
        WireCommentTarget::Node { node } => format!("node {}", node_text(node)),
        WireCommentTarget::Edge { edge } => format!("edge {}", edge_text(edge)),
        WireCommentTarget::Lane { lane } => format!("lane {}", lane_text(lane)),
        WireCommentTarget::Group { group } => format!("group {}", group_text(group)),
    }
}

/// Who wrote a comment, as the agent reading it is told: `person` or `you`.
pub(super) fn author_text(author: WireCommentAuthor) -> &'static str {
    match author {
        WireCommentAuthor::Person => "person",
        WireCommentAuthor::Agent => "you",
    }
}

#[cfg(test)]
mod tests {
    use delta_wire::board_api::{WireComment, WireEdgeMention, WireGroupMention, WireNodeMention};

    use super::*;

    fn node(id: &str, label: &str) -> WireNodeMention {
        WireNodeMention {
            id: id.into(),
            label: label.into(),
        }
    }

    fn thread(awaiting_reply: bool) -> WireCommentThread {
        let comment = |author, at: &str, body: &str| WireComment {
            author,
            written_at: at.into(),
            body: body.into(),
        };
        WireCommentThread {
            id: "t-1".into(),
            target: WireCommentTarget::Edge {
                edge: WireEdgeMention {
                    id: "e-1".into(),
                    from: node("api", "API"),
                    to: node("q", "Queue"),
                    label: Some("enqueues".into()),
                },
            },
            started_at: "2026-12-20T01:00:00Z".into(),
            awaiting_reply,
            resolved: false,
            earlier_comments: None,
            comments: vec![
                comment(
                    WireCommentAuthor::Agent,
                    "2026-12-20T01:00:00Z",
                    "Sync or\nasync?",
                ),
                comment(WireCommentAuthor::Person, "2026-12-20T02:00:00Z", "Async."),
            ],
        }
    }

    #[test]
    fn a_thread_lists_its_comments_oldest_first() {
        assert_eq!(
            comment_thread_text(&thread(true)),
            "thread t-1  edge e-1 \"API\" -> \"Queue\" \"enqueues\"\n\
             you  2026-12-20T01:00:00Z\n\
             \x20   Sync or\n\
             \x20   async?\n\
             person  2026-12-20T02:00:00Z\n\
             \x20   Async.\n\
             awaiting your reply\n"
        );
        assert!(!comment_thread_text(&thread(false)).contains("awaiting"));
        assert!(!comment_thread_text(&thread(false)).contains("resolved"));
    }

    #[test]
    fn a_resolved_thread_says_so() {
        let mut resolved = thread(false);
        resolved.resolved = true;
        assert!(
            comment_thread_text(&resolved).ends_with("    Async.\nresolved by the user\n"),
            "{}",
            comment_thread_text(&resolved)
        );
    }

    #[test]
    fn a_thread_says_how_many_earlier_comments_it_leaves_out() {
        let text = comment_thread_text(&thread(true).without_earlier(1));
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(
            lines[1],
            "1 earlier comment not shown; add --all to read from the start"
        );
        assert_eq!(lines[2], "person  2026-12-20T02:00:00Z");
    }

    #[test]
    fn starting_and_replying_name_the_thread_and_its_target() {
        let mut on_node = thread(false);
        on_node.target = WireCommentTarget::Node {
            node: node("api", "API"),
        };
        assert_eq!(
            started_text(&on_node, "docs/a.board.json", "Sync or\n\n  async?"),
            "started thread t-1 on node api \"API\"\n\
             board: docs/a.board.json\n\
             comment 1: Sync or async?\n"
        );
        let mut on_group = thread(false);
        on_group.target = WireCommentTarget::Group {
            group: WireGroupMention {
                id: "g-1".into(),
                label: "VPC".into(),
            },
        };
        assert_eq!(
            replied_text(&on_group, "a.board.json", "One per region."),
            "replied in thread t-1 on group g-1 \"VPC\"\n\
             board: a.board.json\n\
             comment 1: One per region.\n"
        );
        assert_eq!(
            replied_text(&thread(false), "a.board.json", "Async."),
            "replied in thread t-1 on edge e-1 \"API\" -> \"Queue\" \"enqueues\"\n\
             board: a.board.json\n\
             comment 1: Async.\n"
        );
    }

    #[test]
    fn a_long_comment_is_cut_at_a_character() {
        let whole = "あ".repeat(EXCERPT_MAX_CHARS);
        assert_eq!(excerpt(&whole), whole);
        assert_eq!(excerpt(&format!("{whole}い")), format!("{whole}…"));
    }
}
