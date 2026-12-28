//! The scenario script: what the fake "model" does, in order.
//!
//! A scenario is a JSON file:
//!
//! ```json
//! {
//!   "session_start": "immediate",
//!   "loop": false,
//!   "wrap_pastes": false,
//!   "steps": [
//!     { "type": "await_prompt" },
//!     { "type": "reply", "text": "scripted reply", "thinking": "optional" },
//!     { "type": "stop" }
//!   ]
//! }
//! ```
//!
//! Top-level fields:
//!
//! - `session_start` (default `"immediate"`): when the launch fires its
//!   `SessionStart` hook. `"skip"` never fires it (a launch that hangs before
//!   becoming ready); `{ "delay_ms": N }` fires it after a scripted delay (a
//!   slow cold start).
//! - `loop` (default `false`): when `true`, the step list restarts from the
//!   top after the last step, so one short script can serve an arbitrarily
//!   long conversation.
//! - `wrap_pastes` (default `false`): when `true`, a prompt that arrived as a
//!   bracketed paste of 20 or more (trimmed) characters is wrapped in Claude
//!   Code's `<pasted_content id="xxxx">` block — in both the
//!   `UserPromptSubmit` hook's `prompt` and the `type: "user"` transcript
//!   line — the way recent Claude Code builds submit a paste. Every Delta
//!   send is delivered as a bracketed paste, so this puts a scenario on the
//!   tagged echo path. A typed prompt, a shorter paste, and the launch's
//!   positional prompt stay bare. See [`crate::pasted_content`] for the exact
//!   shape.
//! - `steps`: executed strictly in order. The vocabulary:
//!
//! | step | effect |
//! |---|---|
//! | `await_prompt` | Block until a prompt is submitted (the launch's positional prompt counts), then fire `UserPromptSubmit` and write the user transcript line. |
//! | `reply { text, thinking? }` | Write an assistant transcript line (optional `thinking` block before the text block). `{additional_context}` in `text` substitutes the `additionalContext` the most recent `UserPromptSubmit` hook response injected (empty when none). |
//! | `stream_text { deltas }` | Fire the `MessageDisplay` hook once per entry in `deltas`, mirroring how the real `claude` streams an assistant message's visible text live (before the transcript line lands): the chunks share a fresh `message_id`, carry increasing `index` (0, 1, 2, …), and only the last is `final`. Nothing is written to the transcript — pair it with a following `reply` that persists the full text. |
//! | `tool_use { name, input? }` | Write an assistant `tool_use` line and fire `PreToolUse` with a fresh `tool_use_id`. |
//! | `post_tool_use` | Fire `PostToolUse` for the most recent `tool_use` (its tool name and `tool_use_id`), mirroring how the real `claude` signals a completed tool call. Used to close a subagent's (`Agent`/`Task`) running window without writing a `tool_result`. |
//! | `permission_request { on_allow?, on_deny? }` | Fire `PermissionRequest` for the most recent `tool_use` (an interactive dialog appeared) and BLOCK until the hook responds, exactly like the real `claude` awaiting its permission hook. A decision response (`hookSpecificOutput.decision.behavior`) runs the matching `on_allow`/`on_deny` sub-steps (default empty); an empty passthrough response runs neither — the following steps then play the TUI-answered path. |
//! | `tool_result { is_error? }` | Write the `tool_result` carrier line for the most recent `tool_use`. A successful result reads `done`, except for a background `Agent`/`Task` launch, whose result is the async launch acknowledgement (`Async agent launched successfully.` and the minted `agentId`), as the real `claude` writes it. |
//! | `task_notification { drop_tool_use_id? }` | Write the harness-injected `<task-notification>` completion line for the most recent `tool_use`. The body always includes `<task-id>` (the `agentId` minted at `tool_use` time); `<tool-use-id>` is included by default and omitted when `drop_tool_use_id: true`, modelling the recent Claude Code versions that strip that element from the body. Pair a `tool_use` (with `run_in_background: true` in its input) → `post_tool_use` (the immediate launch ack) → later `task_notification` to model a background subagent's full lifecycle. |
//! | `task_output { status? }` | The parent RETRIEVING the most recent background `tool_use`'s result itself, instead of being told about it: writes a `TaskOutput` assistant `tool_use` (input `{ task_id: <the minted agentId>, block: true }`), fires `PreToolUse`/`PostToolUse` for it, then writes its successful `tool_result` carrying `<retrieval_status>success</retrieval_status>`, `<task_id>` and `<status>` (default `"completed"`; use `"running"` for a non-blocking poll of a task still working, then a second `task_output` step to read the same task once it finished). Claude Code injects NO `<task-notification>` for a task consumed this way, so a scenario models that lifecycle by replacing the `task_notification` step with this one. |
//! | `stop { stop_reason? }` | Fire the `Stop` hook: the turn completed. |
//! | `await_interrupt` | Block until Escape arrives, then write the `[Request interrupted by user]` marker line. No `Stop` fires — exactly like a real interrupt. |
//! | `await_answer` | Block until the keys that answer the most recent `AskUserQuestion` `tool_use` have reached the pane, writing nothing: as many Enters as the widget needs to submit — one for a lone question, and for several questions one per single-select question plus the final submit on the review screen (see `run::question_widget`). The other keys Delta injects (`Down`, `Up`, `Space`, `Right`) do not count. An Escape fails the run: the question was cancelled, not answered. Follow it with the answer's `tool_result`, so the question resolves when it is answered rather than on a timer. |
//! | `await_escape` | Block until Escape arrives, writing nothing. Models cancelling an `AskUserQuestion`: a single Escape cancels the call, after which the scenario writes a `tool_result { is_error: true }` for the question — exactly the bytes a real cancel produces. Unlike `await_interrupt` it writes no marker, so the cancel's `tool_result` is the next step. |
//! | `enqueue_prompt { text }` | A prompt submitted while the turn is busy: write the uuid-less `queue-operation` enqueue line carrying the text and remember it for `dequeue_prompt`. No hook fires at enqueue time. |
//! | `queue_typed_prompt` | Take one prompt from the pane input while claude is compacting and hold it for `dequeue_prompt`: write the `queue-operation` enqueue line claude writes then, without the prompt's text. No hook fires. |
//! | `dequeue_prompt` | Replay the oldest enqueued prompt now that the turn has freed: write the `queue-operation` dequeue line, fire its own `UserPromptSubmit`, then write it as a plain user line (`promptSource: "queued"`) — the same path a TUI-typed prompt takes. |
//! | `delay { ms }` | Sleep. Only for delays the scenario itself is about (e.g. holding a turn open); synchronization belongs to the `await_*` steps. |
//! | `hang` | Block forever (a launch or turn that never progresses). |
//! | `swallow_prompt` | Consume one prompt from the pane input without firing `UserPromptSubmit` and without writing the transcript — models Claude Code's TUI eating a keystroke, whether into the auto-`/compact` routine or into an interactive dialog it put up on its own. The dispatched send stays `Dispatched` behind a missing echo until something re-types it. Repeat the step to swallow a re-type too. |
//! | `local_command` | Consume one prompt from the pane input without firing any hook and without writing the transcript — models a local slash command such as `/cost` on Claude Code 2.1.286 and later, which the TUI runs itself and records nothing for. The same bytes as `swallow_prompt`; named for what Delta should conclude (the command ran), not for a lost keystroke. With `opens_dialog: true` the command then leaves a dialog up, as `/cost` (the usage panel) and `/model` (the model picker) do: every prompt typed into the pane is dropped until an Escape dismisses it, and the step ends on that Escape. |
//! | `relocate { dir }` | Do what Claude Code does when the session enters a worktree (`EnterWorktree`): create `<cwd>/<dir>` as the new working directory, MOVE the transcript to `<transcript dir>/<dir>/<session id>.jsonl` (the old path stops existing), and append a uuid-less `{"type":"relocated","relocatedCwd":…}` line to it. Every later hook reports the new `transcript_path` (and `cwd`), and every later line carries the new `cwd`. Pair it with a `tool_use` for `EnterWorktree` before and a `post_tool_use` after to reproduce the real hook order: the `PreToolUse` still names the old path, the `PostToolUse` is the first to name the new one. A resume after a relocate is not modelled. |
//! | `compact_group` | Write the four-line `/compact` group (caveat + bare command-name + summary + stdout) sharing one `promptId`. The four lines are written ATOMICALLY — one append, one shared `timestamp` — exactly as Claude Code writes a local-command group, so a tail poll can never observe the group half-written. The summary line is the `isCompactSummary:true` record that drives `Effect::AutoCompactFinished` on the server. |
//!
//! How the file is found, in priority order:
//!
//! 1. `FAKE_CLAUDE_SCENARIO` — explicit path.
//! 2. `FAKE_CLAUDE_SCENARIO_DIR` — a directory of scenarios; the launch's
//!    positional first prompt selects `<dir>/<first whitespace token>.json`.
//!    This lets one server (whose spawn command is fixed) run a different
//!    scenario per test: the test encodes the scenario name in the prompt it
//!    sends.
//! 3. Neither set — a built-in echo loop (`await_prompt` → `reply` → `stop`,
//!    looping), so a manually launched fake holds a plausible conversation.

use serde::Deserialize;

mod session_start_mode;
pub use session_start_mode::SessionStartMode;

mod step;
pub use step::Step;

/// A parsed scenario file.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Scenario {
    #[serde(default)]
    pub session_start: SessionStartMode,
    /// Restart the step list from the top after the last step.
    #[serde(default, rename = "loop")]
    pub looped: bool,
    /// Wrap a long pasted prompt in Claude Code's `<pasted_content>` block.
    #[serde(default)]
    pub wrap_pastes: bool,
    pub steps: Vec<Step>,
}

impl Scenario {
    /// Resolve the scenario for this launch. See the module docs for the
    /// priority order; `first_prompt` is the launch's positional prompt, used
    /// for directory-based selection.
    pub fn resolve(first_prompt: Option<&str>) -> Result<Self, String> {
        if let Ok(path) = std::env::var("FAKE_CLAUDE_SCENARIO") {
            return Self::load(&path);
        }
        if let Ok(dir) = std::env::var("FAKE_CLAUDE_SCENARIO_DIR") {
            let token = first_prompt
                .and_then(|p| p.split_whitespace().next())
                .ok_or_else(|| {
                    "FAKE_CLAUDE_SCENARIO_DIR is set but the launch carries no positional \
                        prompt to select a scenario with"
                        .to_owned()
                })?;
            let path = std::path::Path::new(&dir).join(format!("{token}.json"));
            return Self::load(&path.to_string_lossy());
        }
        Ok(Self::echo_loop())
    }

    /// Load and parse a scenario file.
    pub fn load(path: &str) -> Result<Self, String> {
        let content =
            std::fs::read_to_string(path).map_err(|e| format!("read scenario {path}: {e}"))?;
        serde_json::from_str(&content).map_err(|e| format!("parse scenario {path}: {e}"))
    }

    /// The built-in default: answer every prompt with a fixed reply, forever.
    pub fn echo_loop() -> Self {
        Self {
            session_start: SessionStartMode::default(),
            looped: true,
            wrap_pastes: false,
            steps: vec![
                Step::AwaitPrompt,
                Step::Reply {
                    text: "fake-claude scripted reply".to_owned(),
                    thinking: None,
                },
                Step::Stop { stop_reason: None },
            ],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_full_vocabulary() {
        let scenario: Scenario = serde_json::from_str(
            r#"{
                "session_start": { "delay_ms": 250 },
                "loop": true,
                "wrap_pastes": true,
                "steps": [
                    { "type": "await_prompt" },
                    { "type": "stream_text", "deltas": ["hi", " there"] },
                    { "type": "reply", "text": "hi", "thinking": "hmm" },
                    { "type": "tool_use", "name": "Bash", "input": { "command": "ls" } },
                    { "type": "post_tool_use" },
                    { "type": "permission_request",
                      "on_allow": [ { "type": "tool_result" } ],
                      "on_deny": [ { "type": "reply", "text": "denied" } ] },
                    { "type": "tool_result", "is_error": true },
                    { "type": "task_notification" },
                    { "type": "task_output" },
                    { "type": "task_output", "status": "running" },
                    { "type": "stop", "stop_reason": "end_turn" },
                    { "type": "await_interrupt" },
                    { "type": "enqueue_prompt", "text": "queued" },
                    { "type": "dequeue_prompt" },
                    { "type": "delay", "ms": 10 },
                    { "type": "hang" },
                    { "type": "swallow_prompt" },
                    { "type": "local_command" },
                    { "type": "local_command", "opens_dialog": true },
                    { "type": "compact_group" },
                    { "type": "relocate", "dir": "wt" },
                    { "type": "queue_typed_prompt" },
                    { "type": "await_answer" }
                ]
            }"#,
        )
        .unwrap();
        assert_eq!(
            scenario.session_start,
            SessionStartMode::Delayed { delay_ms: 250 }
        );
        assert!(scenario.looped);
        assert!(scenario.wrap_pastes);
        assert_eq!(scenario.steps.len(), 23);
        assert_eq!(scenario.steps[0], Step::AwaitPrompt);
        assert_eq!(
            scenario.steps[1],
            Step::StreamText {
                deltas: vec!["hi".to_owned(), " there".to_owned()]
            }
        );
        assert_eq!(scenario.steps[4], Step::PostToolUse);
        assert_eq!(
            scenario.steps[7],
            Step::TaskNotification {
                drop_tool_use_id: false
            }
        );
        // `task_output` defaults to a finished task; the status is overridable
        // so a scenario can also model a poll of one still working.
        assert_eq!(
            scenario.steps[8],
            Step::TaskOutput {
                status: "completed".to_owned()
            }
        );
        assert_eq!(
            scenario.steps[9],
            Step::TaskOutput {
                status: "running".to_owned()
            }
        );
        assert_eq!(
            scenario.steps[10],
            Step::Stop {
                stop_reason: Some("end_turn".to_owned())
            }
        );
        assert_eq!(scenario.steps[16], Step::SwallowPrompt);
        assert_eq!(
            scenario.steps[17],
            Step::LocalCommand {
                opens_dialog: false
            }
        );
        assert_eq!(
            scenario.steps[18],
            Step::LocalCommand { opens_dialog: true }
        );
        assert_eq!(scenario.steps[19], Step::CompactGroup);
        assert_eq!(
            scenario.steps[20],
            Step::Relocate {
                dir: "wt".to_owned()
            }
        );
        assert_eq!(scenario.steps[21], Step::QueueTypedPrompt);
        assert_eq!(scenario.steps[22], Step::AwaitAnswer);
    }

    /// The fake-mode e2e suite's scenarios, which the web app's
    /// `e2e-fake/` specs select by name.
    const E2E_SCENARIO_DIR: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../frontend/packages/apps/web/e2e-fake/scenarios"
    );

    #[test]
    fn no_ask_user_question_scenario_resolves_the_question_on_a_timer() {
        // A question resolved after a `delay` races the test's clicks: under
        // load the card can clear before they land. Between the question's
        // `tool_use` and its `tool_result`, a scenario waits for the answer
        // (`await_answer`) or the cancel (`await_escape`) instead.
        let mut checked = 0;
        for entry in std::fs::read_dir(E2E_SCENARIO_DIR).expect("read the e2e scenarios") {
            let path = entry.expect("read a scenario entry").path();
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            if !(name.starts_with("ask-user-question") && name.ends_with(".json")) {
                continue;
            }
            let scenario = Scenario::load(&path.to_string_lossy()).expect("load the scenario");
            let question_at = scenario
                .steps
                .iter()
                .position(
                    |step| matches!(step, Step::ToolUse { name, .. } if name == "AskUserQuestion"),
                )
                .unwrap_or_else(|| panic!("{name} asks no AskUserQuestion"));
            let result_at = question_at
                + scenario.steps[question_at..]
                    .iter()
                    .position(|step| matches!(step, Step::ToolResult { .. }))
                    .unwrap_or_else(|| panic!("{name} never resolves its question"));
            let between = &scenario.steps[question_at..result_at];
            assert!(
                !between
                    .iter()
                    .any(|step| matches!(step, Step::Delay { .. })),
                "{name} resolves its question on a timer"
            );
            assert!(
                between
                    .iter()
                    .any(|step| matches!(step, Step::AwaitAnswer | Step::AwaitEscape)),
                "{name} resolves its question without waiting for the answer or the cancel"
            );
            checked += 1;
        }
        assert!(
            checked >= 3,
            "found only {checked} ask-user-question scenarios"
        );
    }

    #[test]
    fn defaults_are_immediate_session_start_no_loop_and_bare_pastes() {
        let scenario: Scenario =
            serde_json::from_str(r#"{ "steps": [ { "type": "await_prompt" } ] }"#).unwrap();
        assert_eq!(scenario.session_start, SessionStartMode::default());
        assert!(!scenario.looped);
        assert!(!scenario.wrap_pastes);
    }

    #[test]
    fn skip_parses_as_a_named_mode() {
        let scenario: Scenario =
            serde_json::from_str(r#"{ "session_start": "skip", "steps": [] }"#).unwrap();
        assert_eq!(
            scenario.session_start,
            SessionStartMode::Named("skip".to_owned())
        );
    }
}
