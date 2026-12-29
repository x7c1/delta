//! The fake's model of Claude Code's `AskUserQuestion` widget: how many Enter
//! presses submit an answer, and the wait for them.
//!
//! While the widget is up, every key typed into the pane goes to it rather
//! than to the composer. Delta answers by injecting the keys a person would
//! press (`Down`/`Up` to move, `Space` to toggle a multi-select option,
//! `Right` to leave a multi-select question, `Enter` to record a choice or
//! submit), so the fake only has to tell when the answer is complete. Of those
//! keys only Enter reaches it as an event — the arrows are consumed by the
//! decoder, and a `Space` lands in the composer buffer that the next Enter
//! submits as a whitespace prompt — so it counts Enters.
//!
//! The count follows the widget behaviour that `delta-usecase`'s
//! `question_keys` module pins and builds its key sequences against:
//!
//! - a lone question, single- or multi-select, is submitted by one Enter (a
//!   single-select one records and submits on its Enter; a multi-select one
//!   leaves with `Right` for the Submit tab, where Enter submits);
//! - in a call of several questions, each single-select question's Enter
//!   records it and advances, a multi-select one advances with `Right`, and
//!   one last Enter submits on the "Review your answers" screen.

use std::sync::mpsc::Receiver;

use serde_json::Value;

use crate::input::InputEvent;

/// The tool whose call raises the widget.
const ASK_USER_QUESTION_TOOL_NAME: &str = "AskUserQuestion";

/// How many Enter presses submit an answer to the `AskUserQuestion` call
/// `tool_name` made with `input` (see the module docs).
pub(super) fn enters_to_submit(tool_name: &str, input: &Value) -> Result<usize, String> {
    if tool_name != ASK_USER_QUESTION_TOOL_NAME {
        return Err(format!(
            "await_answer needs an {ASK_USER_QUESTION_TOOL_NAME} tool_use, but the most \
             recent one is {tool_name}"
        ));
    }
    let questions = input
        .get("questions")
        .and_then(Value::as_array)
        .filter(|questions| !questions.is_empty())
        .ok_or("await_answer: the AskUserQuestion input has no questions")?;
    if questions.len() == 1 {
        return Ok(1);
    }
    let single_select = questions
        .iter()
        .filter(|question| {
            !question
                .get("multiSelect")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .count();
    Ok(single_select + 1)
}

/// Block until `enters` Enter presses have reached the pane. An Enter on a
/// non-empty buffer (after a `Space` toggled an option) counts like a bare one:
/// the widget, not the composer, takes it. An Escape cancels the call instead
/// of answering it, which a scenario waiting for the answer does not expect.
pub(super) fn await_enters(events: &Receiver<InputEvent>, enters: usize) -> Result<(), String> {
    let mut pressed = 0;
    while pressed < enters {
        match events.recv() {
            Ok(InputEvent::EmptyEnter | InputEvent::Prompt(_)) => pressed += 1,
            Ok(InputEvent::Interrupt) => {
                return Err(
                    "await_answer: Escape cancelled the question instead of answering it"
                        .to_owned(),
                );
            }
            Err(_) => return Err("stdin closed while awaiting an answer".to_owned()),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;
    use std::time::Duration;

    use serde_json::json;

    use super::*;
    use crate::input::Submission;

    fn question(multi_select: bool) -> Value {
        json!({ "question": "?", "options": [], "multiSelect": multi_select })
    }

    #[test]
    fn a_lone_question_is_submitted_by_one_enter() {
        for multi_select in [false, true] {
            let input = json!({ "questions": [question(multi_select)] });
            assert_eq!(enters_to_submit("AskUserQuestion", &input), Ok(1));
        }
    }

    #[test]
    fn several_questions_take_an_enter_per_single_select_and_one_to_submit() {
        let input = json!({ "questions": [question(false), question(true)] });
        assert_eq!(enters_to_submit("AskUserQuestion", &input), Ok(2));
        let input = json!({ "questions": [question(false), question(false), question(true)] });
        assert_eq!(enters_to_submit("AskUserQuestion", &input), Ok(3));
        let input = json!({ "questions": [question(true), question(true)] });
        assert_eq!(enters_to_submit("AskUserQuestion", &input), Ok(1));
    }

    #[test]
    fn another_tool_or_no_questions_is_an_error() {
        let input = json!({ "questions": [question(false)] });
        assert!(enters_to_submit("Bash", &input).is_err());
        assert!(enters_to_submit("AskUserQuestion", &json!({ "questions": [] })).is_err());
        assert!(enters_to_submit("AskUserQuestion", &json!({})).is_err());
    }

    #[test]
    fn the_wait_ends_on_the_last_enter_of_the_answer() {
        // The two-question answer Delta injects: Enter (Q1), Space, Down,
        // Down, Space, Right, Enter (submit) — decoded as a bare Enter and a
        // whitespace prompt.
        let (tx, rx) = channel();
        let waiter = std::thread::spawn(move || await_enters(&rx, 2));
        tx.send(InputEvent::EmptyEnter).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        assert!(!waiter.is_finished(), "one Enter must not end the wait");
        tx.send(InputEvent::Prompt(Submission::typed("  ")))
            .unwrap();
        assert_eq!(waiter.join().unwrap(), Ok(()));
    }

    #[test]
    fn an_escape_while_waiting_is_an_error() {
        let (tx, rx) = channel();
        tx.send(InputEvent::Interrupt).unwrap();
        assert!(await_enters(&rx, 1).is_err());
    }

    #[test]
    fn closed_stdin_while_waiting_is_an_error() {
        let (tx, rx) = channel::<InputEvent>();
        drop(tx);
        assert!(await_enters(&rx, 1).is_err());
    }
}
