use delta_wire::board_api::{WireCommentAuthor, WireCommentTarget, WireDiscussion};

use super::changes_text::{edge_text, group_text, lane_text, node_text};
use super::NOTE_INDENT;

/// `discussion <board> <discussion-id>`: the discussion's id and what it is
/// about, how many earlier comments the server left out, if any, then each
/// comment, oldest first, with who wrote it and when above its text, then
/// whether the discussion awaits the agent's reply or the user resolved it.
pub(crate) fn discussion_text(discussion: &WireDiscussion) -> String {
    let mut text = format!(
        "discussion {}  {}\n",
        discussion.id,
        target_text(&discussion.target)
    );
    if let Some(earlier) = discussion.earlier_comments {
        let noun = if earlier == 1 { "comment" } else { "comments" };
        text.push_str(&format!(
            "{earlier} earlier {noun} not shown; add --all to read from the start\n"
        ));
    }
    for comment in &discussion.comments {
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
    if discussion.awaiting_reply {
        text.push_str("awaiting your reply\n");
    }
    if discussion.resolved {
        text.push_str("resolved by the user\n");
    }
    text
}

/// How much of a comment [`written_text`] repeats, in characters.
const EXCERPT_MAX_CHARS: usize = 80;

/// `comment <board> …`: the discussion started, and the comment written.
pub(crate) fn started_text(discussion: &WireDiscussion, board_path: &str, body: &str) -> String {
    format!(
        "started discussion {} on {}\n{}",
        discussion.id,
        target_text(&discussion.target),
        written_text(discussion, board_path, body)
    )
}

/// `reply <board> …`: the discussion replied in, and the comment written.
pub(crate) fn replied_text(discussion: &WireDiscussion, board_path: &str, body: &str) -> String {
    format!(
        "replied in discussion {} on {}\n{}",
        discussion.id,
        target_text(&discussion.target),
        written_text(discussion, board_path, body)
    )
}

/// The lines that follow the discussion a comment was written in: the board, by
/// its path from the session's working directory wherever the command ran,
/// and the comment's place in the discussion, counted from 1, with its start on
/// one line.
///
/// The browser reads these lines, with the one naming the discussion, out of
/// the recorded command's output to link the conversation to the discussion
/// (see `boardCommentMarks.ts` in the web app); change them together.
fn written_text(discussion: &WireDiscussion, board_path: &str, body: &str) -> String {
    // The agent's newest: a person's may already have followed it.
    let place = discussion
        .comments
        .iter()
        .rposition(|comment| comment.author == WireCommentAuthor::Agent)
        .map_or(discussion.comments.len(), |index| index + 1);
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

    fn discussion(awaiting_reply: bool) -> WireDiscussion {
        let comment = |author, at: &str, body: &str| WireComment {
            author,
            written_at: at.into(),
            body: body.into(),
        };
        WireDiscussion {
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
    fn a_discussion_lists_its_comments_oldest_first() {
        assert_eq!(
            discussion_text(&discussion(true)),
            "discussion t-1  edge e-1 \"API\" -> \"Queue\" \"enqueues\"\n\
             you  2026-12-20T01:00:00Z\n\
             \x20   Sync or\n\
             \x20   async?\n\
             person  2026-12-20T02:00:00Z\n\
             \x20   Async.\n\
             awaiting your reply\n"
        );
        assert!(!discussion_text(&discussion(false)).contains("awaiting"));
        assert!(!discussion_text(&discussion(false)).contains("resolved"));
    }

    #[test]
    fn a_resolved_discussion_says_so() {
        let mut resolved = discussion(false);
        resolved.resolved = true;
        assert!(
            discussion_text(&resolved).ends_with("    Async.\nresolved by the user\n"),
            "{}",
            discussion_text(&resolved)
        );
    }

    #[test]
    fn a_discussion_says_how_many_earlier_comments_it_leaves_out() {
        let text = discussion_text(&discussion(true).without_earlier(1));
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(
            lines[1],
            "1 earlier comment not shown; add --all to read from the start"
        );
        assert_eq!(lines[2], "person  2026-12-20T02:00:00Z");
    }

    #[test]
    fn starting_and_replying_name_the_discussion_and_its_target() {
        let mut on_node = discussion(false);
        on_node.target = WireCommentTarget::Node {
            node: node("api", "API"),
        };
        assert_eq!(
            started_text(&on_node, "docs/a.board.json", "Sync or\n\n  async?"),
            "started discussion t-1 on node api \"API\"\n\
             board: docs/a.board.json\n\
             comment 1: Sync or async?\n"
        );
        let mut on_group = discussion(false);
        on_group.target = WireCommentTarget::Group {
            group: WireGroupMention {
                id: "g-1".into(),
                label: "VPC".into(),
            },
        };
        assert_eq!(
            replied_text(&on_group, "a.board.json", "One per region."),
            "replied in discussion t-1 on group g-1 \"VPC\"\n\
             board: a.board.json\n\
             comment 1: One per region.\n"
        );
        assert_eq!(
            replied_text(&discussion(false), "a.board.json", "Async."),
            "replied in discussion t-1 on edge e-1 \"API\" -> \"Queue\" \"enqueues\"\n\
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
