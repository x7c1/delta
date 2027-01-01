use delta_wire::board_api::{WireDiscussionEntry, WireDiscussionsResponse};

use super::discussion_text::{author_text, target_text};

/// `comments <board>`: one line per discussion, those awaiting the agent's
/// reply first, each naming what it is about, how many comments it has, who
/// wrote last, and whether the user resolved it (listed with `--all` only).
pub(crate) fn discussions_text(response: &WireDiscussionsResponse) -> String {
    if response.discussions.is_empty() {
        return "no discussions on this board\n".to_owned();
    }
    let mut text = String::new();
    for discussion in &response.discussions {
        text.push_str(&discussion_line(discussion));
        text.push('\n');
    }
    text
}

/// `<id>  <target>  <n> comments, last by <author> at <time>[, awaiting your
/// reply][, resolved by the user]`.
fn discussion_line(discussion: &WireDiscussionEntry) -> String {
    let noun = if discussion.comments == 1 {
        "comment"
    } else {
        "comments"
    };
    let mut line = format!(
        "{}  {}  {} {noun}, last by {} at {}",
        discussion.id,
        target_text(&discussion.target),
        discussion.comments,
        author_text(discussion.last_author),
        discussion.last_written_at,
    );
    if discussion.awaiting_reply {
        line.push_str(", awaiting your reply");
    }
    if discussion.resolved {
        line.push_str(", resolved by the user");
    }
    line
}

#[cfg(test)]
mod tests {
    use delta_wire::board_api::{WireCommentAuthor, WireCommentTarget, WireNodeMention};

    use super::*;

    #[test]
    fn each_discussion_is_one_line() {
        let response = WireDiscussionsResponse {
            discussions: vec![
                WireDiscussionEntry {
                    id: "t-1".into(),
                    target: WireCommentTarget::Node {
                        node: WireNodeMention {
                            id: "api".into(),
                            label: "API".into(),
                        },
                    },
                    comments: 2,
                    last_author: WireCommentAuthor::Person,
                    last_written_at: "2026-12-20T03:00:00Z".into(),
                    awaiting_reply: true,
                    resolved: false,
                },
                WireDiscussionEntry {
                    id: "t-2".into(),
                    target: WireCommentTarget::Node {
                        node: WireNodeMention {
                            id: "q".into(),
                            label: "Queue".into(),
                        },
                    },
                    comments: 1,
                    last_author: WireCommentAuthor::Agent,
                    last_written_at: "2026-12-20T02:00:00Z".into(),
                    awaiting_reply: false,
                    resolved: false,
                },
                WireDiscussionEntry {
                    id: "t-3".into(),
                    target: WireCommentTarget::Node {
                        node: WireNodeMention {
                            id: "q".into(),
                            label: "Queue".into(),
                        },
                    },
                    comments: 3,
                    last_author: WireCommentAuthor::Person,
                    last_written_at: "2026-12-20T01:00:00Z".into(),
                    awaiting_reply: false,
                    resolved: true,
                },
            ],
        };
        assert_eq!(
            discussions_text(&response),
            "t-1  node api \"API\"  2 comments, last by person at 2026-12-20T03:00:00Z, \
             awaiting your reply\n\
             t-2  node q \"Queue\"  1 comment, last by you at 2026-12-20T02:00:00Z\n\
             t-3  node q \"Queue\"  3 comments, last by person at 2026-12-20T01:00:00Z, \
             resolved by the user\n"
        );
        assert_eq!(
            discussions_text(&WireDiscussionsResponse {
                discussions: vec![]
            }),
            "no discussions on this board\n"
        );
    }
}
