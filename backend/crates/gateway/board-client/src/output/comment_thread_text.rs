use delta_wire::board_api::{WireCommentAuthor, WireCommentTarget, WireCommentThread};

use super::changes_text::{edge_text, node_text};
use super::NOTE_INDENT;

/// `thread <board> <thread-id>`: the thread's id and what it is about, then
/// each comment, oldest first, with who wrote it and when above its text,
/// then whether the thread awaits the agent's reply.
pub(crate) fn comment_thread_text(thread: &WireCommentThread) -> String {
    let mut text = format!("thread {}  {}\n", thread.id, target_text(&thread.target));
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
    text
}

/// `comment <board> …`: the thread started.
pub(crate) fn started_text(thread: &WireCommentThread) -> String {
    format!(
        "started thread {} on {}\n",
        thread.id,
        target_text(&thread.target)
    )
}

/// `reply <board> …`: the thread replied in.
pub(crate) fn replied_text(thread: &WireCommentThread) -> String {
    format!(
        "replied in thread {} on {}\n",
        thread.id,
        target_text(&thread.target)
    )
}

/// `node <id> "<label>"` or `edge <id> "<from>" -> "<to>" ["<label>"]`.
pub(super) fn target_text(target: &WireCommentTarget) -> String {
    match target {
        WireCommentTarget::Node { node } => format!("node {}", node_text(node)),
        WireCommentTarget::Edge { edge } => format!("edge {}", edge_text(edge)),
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
    use delta_wire::board_api::{WireComment, WireEdgeMention, WireNodeMention};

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
    }

    #[test]
    fn starting_and_replying_name_the_thread_and_its_target() {
        let mut on_node = thread(false);
        on_node.target = WireCommentTarget::Node {
            node: node("api", "API"),
        };
        assert_eq!(
            started_text(&on_node),
            "started thread t-1 on node api \"API\"\n"
        );
        assert_eq!(
            replied_text(&thread(false)),
            "replied in thread t-1 on edge e-1 \"API\" -> \"Queue\" \"enqueues\"\n"
        );
    }
}
