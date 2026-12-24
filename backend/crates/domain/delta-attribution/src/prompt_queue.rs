//! Claude Code's own prompt queue, as far as its transcript tells of it.
//!
//! A prompt submitted while Claude Code is busy — running a turn, or
//! compacting — is not lost: Claude Code holds it in a queue of its own and
//! submits it by itself once it is free. It records that in uuid-less
//! `queue-operation` lines, which are not messages and belong to no thread.
//! What Delta needs from them is one fact about the send it is waiting to hear
//! about: Claude Code has it, so it must not be typed again.

use crate::attribute::{Effect, OutstandingSend};
use crate::claude_format;

/// One change to Claude Code's prompt queue: a `queue-operation` line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PromptQueueChange {
    /// A prompt was put in the queue. `text` is what the line carries: the
    /// prompt's text when it was typed during a turn, `None` when it was typed
    /// during a compaction, and the injected text for what the harness queues
    /// itself (a `<task-notification>`, a subagent hand-back).
    Enqueued { text: Option<String> },
    /// The oldest prompt was taken out to be submitted. The line never says
    /// which prompt it was.
    Dequeued,
    /// A prompt was taken out without being submitted as a turn of its own.
    /// `text` is as for [`Self::Enqueued`].
    Removed { text: Option<String> },
}

/// Where the outstanding send stands in Claude Code's prompt queue.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PromptQueuePlace {
    /// Claude Code holds the send and will submit it by itself.
    Waiting,
    /// Claude Code took a prompt out of the queue, so the send's submission is
    /// due.
    Taken,
    /// The send was taken out of the queue without being submitted.
    Removed,
}

/// What `changes` say about the one outstanding send, in file order.
///
/// A line that carries a text concerns the send only when it is the send's own
/// text; that sets aside what the harness queues. A line without one is a
/// prompt typed into the pane, and while a send is outstanding the prompt in
/// the pane is that send — the same positional rule its echo is matched by.
pub fn prompt_queue_effects(
    changes: &[PromptQueueChange],
    outstanding: Option<&OutstandingSend>,
) -> Vec<Effect> {
    let Some(send) = outstanding else {
        return Vec::new();
    };
    let is_the_send = |text: &Option<String>| {
        text.as_deref()
            .is_none_or(|text| claude_format::prompt_echoes_send(&send.text, text))
    };
    changes
        .iter()
        .filter_map(|change| match change {
            PromptQueueChange::Enqueued { text } => {
                is_the_send(text).then_some(PromptQueuePlace::Waiting)
            }
            PromptQueueChange::Dequeued => Some(PromptQueuePlace::Taken),
            PromptQueueChange::Removed { text } => {
                is_the_send(text).then_some(PromptQueuePlace::Removed)
            }
        })
        .map(|place| Effect::SendInPromptQueue {
            send_id: send.id,
            place,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use delta_model::ThreadId;

    fn send(text: &str) -> OutstandingSend {
        OutstandingSend {
            id: 7,
            thread_id: ThreadId(1),
            semantic_parent_uuid: None,
            text: text.to_owned(),
            task_id: None,
        }
    }

    fn enqueued(text: Option<&str>) -> PromptQueueChange {
        PromptQueueChange::Enqueued {
            text: text.map(str::to_owned),
        }
    }

    fn places(changes: &[PromptQueueChange]) -> Vec<PromptQueuePlace> {
        prompt_queue_effects(changes, Some(&send("the prompt")))
            .into_iter()
            .map(|effect| match effect {
                Effect::SendInPromptQueue { send_id: 7, place } => place,
                other => panic!("unexpected effect {other:?}"),
            })
            .collect()
    }

    #[test]
    fn a_typed_prompt_is_the_outstanding_send_with_or_without_its_text() {
        assert_eq!(places(&[enqueued(None)]), [PromptQueuePlace::Waiting]);
        assert_eq!(
            places(&[enqueued(Some("the prompt"))]),
            [PromptQueuePlace::Waiting]
        );
    }

    #[test]
    fn what_the_harness_queues_is_not_the_send() {
        let notification = Some("<task-notification>\n<task-id>a</task-id>".to_owned());
        assert!(places(&[
            PromptQueueChange::Enqueued {
                text: notification.clone()
            },
            PromptQueueChange::Removed { text: notification },
        ])
        .is_empty());
    }

    #[test]
    fn the_send_is_followed_out_of_the_queue() {
        assert_eq!(
            places(&[enqueued(None), PromptQueueChange::Dequeued]),
            [PromptQueuePlace::Waiting, PromptQueuePlace::Taken]
        );
        assert_eq!(
            places(&[enqueued(None), PromptQueueChange::Removed { text: None }]),
            [PromptQueuePlace::Waiting, PromptQueuePlace::Removed]
        );
    }

    #[test]
    fn nothing_is_reported_without_an_outstanding_send() {
        assert!(prompt_queue_effects(&[enqueued(None)], None).is_empty());
    }
}
