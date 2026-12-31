use delta_wire::board_api::{WireCommentThreadEntry, WireCommentThreadsResponse};

use super::comment_thread_text::{author_text, target_text};

/// `comments <board>`: one line per thread, those awaiting the agent's reply
/// first, each naming what it is about, how many comments it has, who
/// wrote last, and whether the user resolved it (listed with `--all` only).
pub(crate) fn comment_threads_text(response: &WireCommentThreadsResponse) -> String {
    if response.threads.is_empty() {
        return "no comment threads on this board\n".to_owned();
    }
    let mut text = String::new();
    for thread in &response.threads {
        text.push_str(&thread_line(thread));
        text.push('\n');
    }
    text
}

/// `<id>  <target>  <n> comments, last by <author> at <time>[, awaiting your
/// reply][, resolved by the user]`.
fn thread_line(thread: &WireCommentThreadEntry) -> String {
    let noun = if thread.comments == 1 {
        "comment"
    } else {
        "comments"
    };
    let mut line = format!(
        "{}  {}  {} {noun}, last by {} at {}",
        thread.id,
        target_text(&thread.target),
        thread.comments,
        author_text(thread.last_author),
        thread.last_written_at,
    );
    if thread.awaiting_reply {
        line.push_str(", awaiting your reply");
    }
    if thread.resolved {
        line.push_str(", resolved by the user");
    }
    line
}

#[cfg(test)]
mod tests {
    use delta_wire::board_api::{WireCommentAuthor, WireCommentTarget, WireNodeMention};

    use super::*;

    #[test]
    fn each_thread_is_one_line() {
        let response = WireCommentThreadsResponse {
            threads: vec![
                WireCommentThreadEntry {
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
                WireCommentThreadEntry {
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
                WireCommentThreadEntry {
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
            comment_threads_text(&response),
            "t-1  node api \"API\"  2 comments, last by person at 2026-12-20T03:00:00Z, \
             awaiting your reply\n\
             t-2  node q \"Queue\"  1 comment, last by you at 2026-12-20T02:00:00Z\n\
             t-3  node q \"Queue\"  3 comments, last by person at 2026-12-20T01:00:00Z, \
             resolved by the user\n"
        );
        assert_eq!(
            comment_threads_text(&WireCommentThreadsResponse { threads: vec![] }),
            "no comment threads on this board\n"
        );
    }
}
