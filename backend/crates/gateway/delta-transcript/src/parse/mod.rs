//! Parsing a single JSONL transcript line into a [`TranscriptMessage`].

mod raw_attachment;
mod raw_content;
mod raw_content_block;
mod raw_line;
mod raw_message;

use delta_model::{ContentBlock, MessageUuid, PromptId, Role};
use delta_usecase::{PromptQueueChange, TranscriptMessage};

use raw_content::RawContent;
use raw_line::RawLine;

/// What a single transcript line parses into.
///
/// Most lines yield a [`TranscriptMessage`]; a `system`/`turn_duration` line
/// yields no message but carries the turn's latency, which the reader correlates
/// back onto that turn's assistant message (see [`correlate_turn_durations`]).
/// A `relocated` line yields no message but names the working directory the
/// transcript was moved for. A blank/no-uuid/duration-less line yields
/// [`ParsedLine::Skip`].
#[derive(Debug)]
pub(crate) enum ParsedLine {
    /// A real message line. Boxed because a [`TranscriptMessage`] is far larger
    /// than the other variants, which would otherwise bloat every `ParsedLine`.
    Message(Box<TranscriptMessage>),
    /// A `system`/`turn_duration` line: the turn's response time, to be
    /// correlated onto the turn's assistant message.
    TurnDuration { duration_ms: f64 },
    /// A `type: "relocated"` line: Claude Code moved the transcript to the
    /// project directory of `cwd` (on entering a worktree) and appended this
    /// line to the moved file.
    Relocated { cwd: String },
    /// A `type: "queue-operation"` line: Claude Code's own prompt queue moved.
    PromptQueue(PromptQueueChange),
    /// A line that produces nothing (blank, no uuid, or no usable payload).
    Skip,
}

/// Markers Claude Code writes at the start of a slash/local command's captured
/// output, recorded as a `type: "user"` line WITHOUT `isMeta`. These structural
/// prefixes let the parser fold the output to [`Role::Meta`] (like the group's
/// caveat) rather than rendering it as a human user turn.
const LOCAL_COMMAND_OUTPUT_MARKERS: [&str; 2] =
    ["<local-command-stdout>", "<local-command-stderr>"];

/// Whether a user line's leading text is a local command's captured output.
fn is_local_command_output_marker(text: &str) -> bool {
    LOCAL_COMMAND_OUTPUT_MARKERS
        .iter()
        .any(|marker| text.starts_with(marker))
}

/// Prefix Claude Code writes on the `type: "system"` / `subtype: "informational"`
/// notice it emits when the user types a slash command it does not recognize
/// (e.g. `/review-pr` when no such command exists). Unlike a KNOWN local command,
/// an unknown command fires NEITHER a `UserPromptSubmit` echo NOR a `Stop` hook
/// and writes no `user`/`assistant` line — only this one warning, whose text is a
/// TOP-LEVEL `content` string. Delta surfaces that content (so the warning renders
/// and attribution can correlate it against the stuck send) whereas it drops the
/// top-level `content` of every OTHER informational subtype.
const UNKNOWN_COMMAND_NOTICE_PREFIX: &str = "Unknown command:";

/// Whether an `informational` system line's leading text is the unknown-command
/// notice Claude Code writes for an unrecognized slash command.
fn is_unknown_command_notice_marker(text: &str) -> bool {
    text.starts_with(UNKNOWN_COMMAND_NOTICE_PREFIX)
}

/// Parse one JSONL line into a message, ignoring non-message outcomes.
///
/// Thin wrapper over `parse_line_outcome` kept for callers (and tests) that
/// only care about message lines: a `turn_duration` system line — which carries
/// no message — collapses to `Ok(None)` here, exactly like a blank or no-uuid
/// line. The reader uses `parse_line_outcome` directly so it can correlate a
/// turn's duration onto its assistant message.
pub fn parse_line(line: &str) -> Result<Option<TranscriptMessage>, serde_json::Error> {
    Ok(match parse_line_outcome(line)? {
        ParsedLine::Message(msg) => Some(*msg),
        ParsedLine::TurnDuration { .. }
        | ParsedLine::Relocated { .. }
        | ParsedLine::PromptQueue(_)
        | ParsedLine::Skip => None,
    })
}

/// Parse one JSONL line into a [`ParsedLine`].
pub(crate) fn parse_line_outcome(line: &str) -> Result<ParsedLine, serde_json::Error> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Ok(ParsedLine::Skip);
    }
    let raw: RawLine = serde_json::from_str(trimmed)?;

    // A `system`/`turn_duration` line carries the turn's latency but no message.
    // Surface it as its own outcome so the reader can correlate the duration
    // onto the turn's assistant message (it itself never becomes a message).
    if raw.line_type.as_deref() == Some("system") && raw.subtype.as_deref() == Some("turn_duration")
    {
        return Ok(match raw.duration_ms {
            Some(duration_ms) => ParsedLine::TurnDuration { duration_ms },
            None => ParsedLine::Skip,
        });
    }

    // A `relocated` line is uuid-less bookkeeping, not a message, but the
    // working directory it names is what the session moved to.
    if raw.line_type.as_deref() == Some("relocated") {
        return Ok(match raw.relocated_cwd {
            Some(cwd) => ParsedLine::Relocated { cwd },
            None => ParsedLine::Skip,
        });
    }

    // A `queue-operation` line is the uuid-less bookkeeping record claude
    // writes when a prompt is submitted while it is busy, and again when the
    // prompt leaves its queue. It is not a message: the queued prompt's real
    // one is the plain `type: "user"` line claude replays at dequeue (which
    // fires its own `UserPromptSubmit` and flows the normal parse/attribution
    // path). It is surfaced because it is the only sign that claude has a
    // prompt Delta typed and has not heard about yet.
    if raw.line_type.as_deref() == Some("queue-operation") {
        let text = match raw.content {
            Some(RawContent::Text(text)) => Some(text),
            _ => None,
        };
        return Ok(match raw.operation.as_deref() {
            Some("enqueue") => ParsedLine::PromptQueue(PromptQueueChange::Enqueued { text }),
            Some("dequeue") => ParsedLine::PromptQueue(PromptQueueChange::Dequeued),
            // `remove`, and any other way out of the queue a version may
            // write: the prompt left without being submitted from it.
            Some(_) => ParsedLine::PromptQueue(PromptQueueChange::Removed { text }),
            None => ParsedLine::Skip,
        });
    }

    // A line without a uuid is not a message we can address; skip it. The
    // other uuid-less records
    // Claude Code writes beside a transcript move — `worktree-state` (the
    // worktree the session is in) and `pr-link` (a pull request it opened) —
    // are skipped the same way.
    let Some(uuid) = raw.uuid else {
        return Ok(ParsedLine::Skip);
    };

    // A `queued_command` attachment carries a prompt delivered while a turn
    // was in flight, recorded ONLY as this attachment — never as a normal
    // `type: "user"` line — so without special handling it parses as a
    // contentless `Role::Other` line. It has two uses; keep both paths:
    //
    // - LEGACY human-typed queued prompts. Older claude versions recorded a
    //   prompt typed mid-turn this way; dropping it would make it invisible
    //   and uncorrelatable to its queued send, putting the whole turn on
    //   `main`. Current claude writes a `queue-operation` line instead and
    //   replays the prompt as a plain user line (see the queued-prompt drift
    //   note in docs/guides/development/canary.md), but transcripts recorded
    //   by older versions are still resumed and viewed.
    // - CURRENT harness injections delivered mid-turn: background-task
    //   `<task-notification>`s (`commandMode: "task-notification"`, no
    //   attachment `isMeta`) and subagent hand-backs (`commandMode:
    //   "prompt"`, attachment `isMeta: true`).
    //
    // Surface the prompt text as the line's content either way. Classify it
    // as `Role::User` (flagged `is_queued_command`) unless the attachment
    // itself is `isMeta` (the hand-back case): then it folds to `Role::Meta`,
    // exactly like the idle hand-back, an `isMeta` user line.
    let queued_attachment = raw
        .attachment
        .as_ref()
        .filter(|a| a.attachment_type.as_deref() == Some("queued_command"));
    let queued_prompt = queued_attachment.and_then(|a| a.prompt.clone());
    let is_meta_queued_command =
        queued_prompt.is_some() && queued_attachment.is_some_and(|a| a.is_meta == Some(true));
    // Only a queued command surfaced as `Role::User` carries the flag. Its one
    // consumer is attribution's human-turn branch (an uncorrelated queued
    // command inherits `carry_thread` instead of resetting to `main`); a meta
    // line never reaches that branch — it is not a human turn and inherits
    // `carry_thread` like every other non-human line — so flagging it would
    // only blur the flag's meaning ("a queued prompt shown as a user turn").
    let is_queued_command = queued_prompt.is_some() && !is_meta_queued_command;

    // `isMeta` lines are harness-injected (skill bodies, system reminders,
    // local-command output) recorded as `type: "user"` but not human-authored.
    // Read it before `raw.message` is moved out below.
    let is_meta = raw.is_meta == Some(true);

    // `isCompactSummary` marks the synthetic `/compact` summary line; see the
    // field docstring on [`RawLine`] for why it must classify away from `User`.
    let is_compact_summary = raw.is_compact_summary == Some(true);

    // Claude Code up to 2.1.285 recorded a slash/local command's captured
    // output as a `type: "system"` / `subtype: "local_command"` line whose
    // payload is a TOP-LEVEL `content` string (no embedded `message`, no
    // `promptId`); still earlier versions recorded it as a `type: "user"`
    // line with the payload in `message.content`. Detect the subtype shape
    // here. (From 2.1.286 a local command such as `/cost` writes no line at
    // all; the subtype still appears for other command output, e.g. a forked
    // skill launch.)
    let is_local_command_subtype = raw.line_type.as_deref() == Some("system")
        && raw.subtype.as_deref() == Some("local_command");

    // The unknown-command notice: Claude Code emits a `type: "system"` /
    // `subtype: "informational"` line whose TOP-LEVEL `content` is
    // `Unknown command: <command>` when the user types a slash command it does
    // not recognize. Like a known local command it fires no echo and no `Stop`,
    // so its content must be surfaced — both to render the "Unknown command: …"
    // warning and to let attribution correlate it against the send that was
    // dispatched for the command and is now stuck `AwaitingEcho`. Every OTHER
    // informational subtype (`away_summary`, `scheduled_task_fire`, …) keeps
    // dropping its top-level content, as today.
    let is_unknown_command_notice = raw.line_type.as_deref() == Some("system")
        && raw.subtype.as_deref() == Some("informational")
        && matches!(
            &raw.content,
            Some(RawContent::Text(text)) if is_unknown_command_notice_marker(text.trim_start())
        );

    // The model that produced this line lives on the embedded message
    // (`message.model`), present on assistant lines only. Take it before the
    // message is moved out for content below.
    let model = raw.message.as_ref().and_then(|m| m.model.clone());

    // Resolve the line's effective content: prefer the embedded
    // `message.content`, and fall back to the top-level `content` for the
    // `local_command` subtype and the unknown-command notice — the two
    // `type: "system"` shapes Delta renders. Every other subtype (`away_summary`,
    // other `informational` lines, `scheduled_task_fire`, …) carries a top-level
    // `content` Delta does not render, so they keep producing empty content.
    let message_content = raw.message.and_then(|m| m.content);
    let effective_content =
        message_content.or(if is_local_command_subtype || is_unknown_command_notice {
            raw.content
        } else {
            None
        });

    // A slash/local command (e.g. `/review-pr`) recorded its captured output
    // WITHOUT `isMeta` up to Claude Code 2.1.285 — only the leading caveat
    // line of the group is flagged. So fold to `Role::Meta` when either the
    // `local_command` subtype matches or the content's leading token is a
    // `<local-command-stdout>` / `<local-command-stderr>` marker (the legacy
    // shape), matching the caveat instead of rendering it as a human user
    // turn. (The bare command-name line of the same group carries no marker;
    // it is folded by the attribution layer, which groups it by the caveat's
    // `promptId`.) Detected here, at line-classification time, so the fold is
    // robust even in a sync window that did not include the caveat line.
    let effective_leading_text = match &effective_content {
        Some(RawContent::Text(text)) => Some(text.as_str()),
        Some(RawContent::Blocks(_)) | None => None,
    };
    let is_local_command_output = is_local_command_subtype
        || effective_leading_text
            .is_some_and(|text| is_local_command_output_marker(text.trim_start()));

    // `isApiErrorMessage` marks a synthetic assistant line Claude writes when a
    // turn ends on an API error (usage/session limit, rate limit, any API
    // failure) instead of completing normally. Such a turn-end fires no `Stop`
    // hook and writes no interrupt marker, so the fold keys on this flag to feed
    // the turn machine back to idle. Default `false` when the field is absent.
    let is_api_error = raw.is_api_error_message == Some(true);

    // `promptSource: "queued"` marks the replay of a prompt the CLI buffered
    // while a turn was in flight, later written back as an ordinary
    // `type: "user"` line. Attribution keys on this to keep a post-compact
    // queued replay out of the local-command group it shares a `promptId`
    // with (see the `is_queued_replay` guard in `attribute.rs`). Independent
    // of `is_queued_command`, which flags the `queued_command` attachment
    // shape.
    let is_queued_replay = raw.prompt_source.as_deref() == Some("queued");

    let role = if is_compact_summary {
        Role::CompactSummary
    } else if is_queued_command {
        Role::User
    } else if is_meta || is_meta_queued_command || is_local_command_output {
        Role::Meta
    } else {
        raw.line_type
            .as_deref()
            .map(Role::from_transcript_type)
            .unwrap_or(Role::Other)
    };

    let content = if let Some(prompt) = queued_prompt {
        vec![ContentBlock::Text { text: prompt }]
    } else {
        match effective_content {
            Some(RawContent::Text(text)) => vec![ContentBlock::Text { text }],
            Some(RawContent::Blocks(blocks)) => {
                blocks.into_iter().map(ContentBlock::from).collect()
            }
            None => Vec::new(),
        }
    };

    Ok(ParsedLine::Message(Box::new(TranscriptMessage {
        uuid: MessageUuid::from(uuid),
        role,
        linear_parent_uuid: raw.parent_uuid.map(MessageUuid::from),
        prompt_id: raw.prompt_id.map(PromptId::from),
        content,
        created_at: raw.timestamp,
        // The reader assigns the real line index; a standalone parse defaults to
        // 0 since it has no file position.
        seq: 0,
        is_queued_command,
        is_queued_replay,
        is_api_error,
        model,
        git_branch: raw.git_branch,
        cwd: raw.cwd,
        // The duration arrives on a separate `turn_duration` line; the reader
        // correlates it onto this message afterwards (see the reader).
        response_time_ms: None,
    })))
}

/// Correlate each turn's `turn_duration` onto its assistant message.
///
/// A `system`/`turn_duration` line carries the turn's latency but no message; it
/// is written right after the turn's final assistant line (the chain is
/// `assistant → stop_hook_summary → turn_duration`). So a duration is attributed
/// to the **most recent assistant message** that precedes it in file order. The
/// `outcomes` slice is the per-line parse results in file order; this back-fills
/// `response_time_ms` on the matching assistant message in place.
///
/// Lives here (not in the reader) so it is unit-testable over a fixture of raw
/// lines, and so the file-position/seq bookkeeping in the reader stays simple.
pub(crate) fn correlate_turn_durations(outcomes: &mut [ParsedLine]) {
    for idx in 0..outcomes.len() {
        let ParsedLine::TurnDuration { duration_ms } = outcomes[idx] else {
            continue;
        };
        // Walk back to the nearest preceding assistant message and stamp it.
        for prior in outcomes[..idx].iter_mut().rev() {
            if let ParsedLine::Message(msg) = prior {
                if msg.role == Role::Assistant {
                    msg.response_time_ms = Some(duration_ms);
                    break;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_user_line_with_string_content() {
        let line = r#"{"uuid":"u1","parentUuid":null,"type":"user","promptId":"p1","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"hello"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.uuid, MessageUuid::from("u1"));
        assert_eq!(msg.role, Role::User);
        assert_eq!(msg.linear_parent_uuid, None);
        assert_eq!(msg.prompt_id, Some(PromptId::from("p1")));
        assert_eq!(msg.flatten_text().as_deref(), Some("hello"));
    }

    #[test]
    fn parses_assistant_line_with_block_content() {
        let line = r#"{"uuid":"a1","parentUuid":"u1","type":"assistant","message":{"role":"assistant","content":[{"type":"thinking","thinking":"hmm"},{"type":"text","text":"hi"},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Assistant);
        assert_eq!(msg.linear_parent_uuid, Some(MessageUuid::from("u1")));
        assert_eq!(msg.content.len(), 3);
        assert_eq!(msg.flatten_text().as_deref(), Some("hmm\nhi"));
    }

    #[test]
    fn unknown_content_block_kind_parses_as_explicit_other() {
        // Unknown block kinds must not fail the parse: they surface as the
        // domain's explicit `Other` variant while known siblings still parse.
        let line = r#"{"uuid":"a2","type":"assistant","message":{"role":"assistant","content":[{"type":"image","source":{"x":1}},{"type":"text","text":"hi"}]}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.content[0], ContentBlock::Other);
        assert_eq!(msg.flatten_text().as_deref(), Some("hi"));
    }

    #[test]
    fn queue_operation_line_is_not_a_message() {
        // Claude's bookkeeping record for a prompt submitted while it is busy.
        // The prompt's real message is the plain user line replayed at dequeue.
        let line = r#"{"type":"queue-operation","operation":"enqueue","content":"Reply with only the word: ok","sessionId":"s1","timestamp":"2026-01-01T00:00:00Z"}"#;
        assert!(parse_line(line).unwrap().is_none());
    }

    #[test]
    fn queue_operation_lines_report_the_prompt_queue() {
        let change = |line| match parse_line_outcome(line).unwrap() {
            ParsedLine::PromptQueue(change) => change,
            other => panic!("not a prompt queue change: {other:?}"),
        };
        // A prompt typed during a compaction is recorded without its text.
        assert_eq!(
            change(r#"{"type":"queue-operation","operation":"enqueue","sessionId":"s1"}"#),
            PromptQueueChange::Enqueued { text: None }
        );
        assert_eq!(
            change(r#"{"type":"queue-operation","operation":"enqueue","content":"hi"}"#),
            PromptQueueChange::Enqueued {
                text: Some("hi".to_owned())
            }
        );
        assert_eq!(
            change(r#"{"type":"queue-operation","operation":"dequeue"}"#),
            PromptQueueChange::Dequeued
        );
        assert_eq!(
            change(r#"{"type":"queue-operation","operation":"remove","content":"hi"}"#),
            PromptQueueChange::Removed {
                text: Some("hi".to_owned())
            }
        );
    }

    #[test]
    fn dequeued_user_line_parses_as_a_plain_user_message() {
        // The replay current claude writes when a queued prompt dequeues: an
        // ordinary `type: "user"` line carrying a `promptSource: "queued"`
        // provenance field. The parse surfaces it as a plain user line (it
        // must not perturb `role` or `flatten_text`) and lifts the provenance
        // to the new `is_queued_replay` flag, which attribution reads to keep
        // the replay out of a local-command group when the queue drains right
        // after a `/compact`. `is_queued_command` — the `queued_command`
        // attachment shape's flag — stays `false`; the two flags are distinct.
        let line = r#"{"uuid":"u9","parentUuid":"m8","type":"user","promptSource":"queued","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"Reply with only the word: ok"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::User);
        assert_eq!(
            msg.flatten_text().as_deref(),
            Some("Reply with only the word: ok")
        );
        assert!(msg.is_queued_replay);
        assert!(!msg.is_queued_command);
    }

    #[test]
    fn ordinary_user_line_is_not_flagged_queued_replay() {
        // A user line with no `promptSource` field must leave `is_queued_replay`
        // false: the flag is opt-in on the modern replay shape only.
        let line = r#"{"uuid":"u1","type":"user","message":{"role":"user","content":"hi"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert!(!msg.is_queued_replay);
    }

    #[test]
    fn non_queued_prompt_source_leaves_the_replay_flag_false() {
        // A user line whose `promptSource` is anything other than `"queued"`
        // (here `"cli"`, the ordinary interactive-submit provenance) is NOT a
        // buffered-queue replay and must not set the flag.
        let line = r#"{"uuid":"u1","type":"user","promptSource":"cli","message":{"role":"user","content":"hi"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert!(!msg.is_queued_replay);
    }

    #[test]
    fn legacy_queued_command_attachment_parses_as_user_prompt() {
        // LEGACY FORMAT: older claude versions recorded a prompt queued while
        // a turn was in flight only as this attachment, with no `message`
        // content. It must surface as a user message carrying the queued
        // prompt so old transcripts still display and correlate.
        let line = r#"{"uuid":"q1","parentUuid":"a0","type":"attachment","timestamp":"2026-01-01T00:00:00Z","attachment":{"type":"queued_command","prompt":"queued while the turn was busy","commandMode":"prompt"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.uuid, MessageUuid::from("q1"));
        assert_eq!(msg.role, Role::User);
        assert_eq!(msg.linear_parent_uuid, Some(MessageUuid::from("a0")));
        assert_eq!(
            msg.flatten_text().as_deref(),
            Some("queued while the turn was busy")
        );
        assert!(msg.is_queued_command);
        // Orthogonality pin: the `queued_command` attachment shape sets ONLY
        // `is_queued_command`; the MODERN `promptSource: "queued"` replay flag
        // must stay false so downstream fold logic (compact-group exclusion)
        // keys off the correct provenance.
        assert!(!msg.is_queued_replay);
    }

    #[test]
    fn mid_turn_subagent_hand_back_queued_command_parses_as_meta() {
        // CURRENT SHAPE: a background subagent's final report handed back
        // while the parent session is mid-turn. Claude writes it as a
        // `queued_command` attachment with `commandMode: "prompt"`, the
        // attachment's own `isMeta: true`, and a peer hand-back `origin` (the
        // line itself carries no `isMeta`). It is a harness injection, so it
        // must fold to `Role::Meta` like the idle shape (an `isMeta` user
        // line), not render as a human user turn.
        let line = r#"{"parentUuid":"a1","isSidechain":false,"attachment":{"type":"queued_command","prompt":"<agent-message from=\"a0000000000000001\">\n[Subagent hand-back] The text below is the final report of a subagent this session delegated to.\n  result: success\n</agent-message>","commandMode":"prompt","origin":{"kind":"peer","from":"a0000000000000001","senderTaskId":"a0000000000000001","name":"general-purpose","body":"[Subagent hand-back] The text below is the final report of a subagent this session delegated to.","handback":true,"handbackReportText":"result: success"},"timestamp":"2026-10-16T15:12:39.751Z","isMeta":true},"type":"attachment","uuid":"q1","timestamp":"2026-10-16T15:12:39.751Z","renderedRole":"system","sessionId":"s1","version":"2.1.301"}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.uuid, MessageUuid::from("q1"));
        assert_eq!(msg.role, Role::Meta);
        assert_eq!(msg.linear_parent_uuid, Some(MessageUuid::from("a1")));
        assert!(
            msg.flatten_text()
                .as_deref()
                .is_some_and(|text| text.starts_with("<agent-message from=")),
            "the hand-back prompt must still be surfaced as the line's content"
        );
        // The flag marks a queued prompt surfaced as a user turn; a meta line
        // never takes attribution's human-turn branch that reads it.
        assert!(!msg.is_queued_command);
        assert!(!msg.is_queued_replay);
    }

    #[test]
    fn mid_turn_task_notification_queued_command_stays_a_queued_user_line() {
        // CURRENT SHAPE: a background task's completion delivered mid-turn as
        // a `queued_command` attachment with `commandMode:
        // "task-notification"` and NO attachment `isMeta`. It stays a
        // `Role::User` line flagged `is_queued_command`: the task-notification
        // card and launch-thread resolution depend on the `Role::User` (they
        // recognize the notification by its text, not by the flag).
        let line = r#"{"uuid":"q2","parentUuid":"a1","type":"attachment","timestamp":"2026-10-16T15:12:39.751Z","attachment":{"type":"queued_command","prompt":"<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>","commandMode":"task-notification"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::User);
        assert!(msg.is_queued_command);
        assert!(msg
            .flatten_text()
            .as_deref()
            .is_some_and(|text| text.starts_with("<task-notification>")));
    }

    #[test]
    fn queued_command_with_attachment_is_meta_false_stays_a_user_line() {
        // Only an explicit attachment-level `isMeta: true` reclassifies a
        // queued command; `false` behaves like an absent flag.
        let line = r#"{"uuid":"q3","type":"attachment","attachment":{"type":"queued_command","prompt":"typed while busy","commandMode":"prompt","isMeta":false}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::User);
        assert!(msg.is_queued_command);
    }

    #[test]
    fn non_queued_attachment_is_inert_other_line() {
        // An attachment that is not a queued command carries no prompt: it stays
        // a contentless `Other` line and is not flagged as a queued command.
        let line = r#"{"uuid":"x1","type":"attachment","attachment":{"type":"image","path":"/tmp/a.png"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Other);
        assert!(msg.content.is_empty());
        assert!(!msg.is_queued_command);
    }

    #[test]
    fn ordinary_user_line_is_not_flagged_queued() {
        let line = r#"{"uuid":"u1","type":"user","message":{"role":"user","content":"hi"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert!(!msg.is_queued_command);
    }

    #[test]
    fn meta_user_line_parses_as_meta_role() {
        // A harness-injected line: recorded as `type: "user"` but flagged
        // `isMeta`. It must classify as `Role::Meta`, not a human turn.
        let line = r#"{"uuid":"m1","type":"user","isMeta":true,"message":{"role":"user","content":"<system-reminder>injected body</system-reminder>"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Meta);
        assert_eq!(
            msg.flatten_text().as_deref(),
            Some("<system-reminder>injected body</system-reminder>")
        );
        assert!(!msg.is_queued_command);
    }

    #[test]
    fn ordinary_user_line_without_meta_is_user_role() {
        let line = r#"{"uuid":"u3","type":"user","message":{"role":"user","content":"hi"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::User);
    }

    #[test]
    fn compact_summary_user_line_parses_as_compact_summary_role() {
        // When `/compact` runs Claude Code writes a single synthetic line as a
        // `type: "user"` record carrying `isCompactSummary: true` with the
        // previous-conversation summary. It is not a human turn: classify it as
        // `Role::CompactSummary` so attribution does not match it against an
        // outstanding send (which would wedge the send forever) nor reset
        // `carry_thread` to main (which would corrupt thread attribution).
        let line = r#"{"uuid":"cs1","type":"user","isCompactSummary":true,"message":{"role":"user","content":"<summary of the previous conversation>"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::CompactSummary);
        assert_eq!(
            msg.flatten_text().as_deref(),
            Some("<summary of the previous conversation>")
        );
        assert!(!msg.is_queued_command);
    }

    #[test]
    fn local_command_stdout_line_is_meta_even_without_is_meta_flag() {
        // A slash/local command (e.g. `/review-pr`) records its captured output
        // as a `type: "user"` line WITHOUT `isMeta`. It is command machinery, so
        // it must fold as `Role::Meta`, not render as a human user turn.
        let line = r#"{"uuid":"o1","type":"user","promptId":"p1","message":{"role":"user","content":"<local-command-stdout>\nPENDING review created.\n</local-command-stdout>"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Meta);
        assert!(!msg.is_queued_command);
    }

    #[test]
    fn current_shape_local_command_system_line_folds_to_meta_and_surfaces_content() {
        // CURRENT SHAPE (Claude Code ~v2.1.199): a slash/local command records
        // its captured output as a single `type: "system"` /
        // `subtype: "local_command"` line whose payload is a TOP-LEVEL `content`
        // string — no embedded `message`, no `promptId`. It must fold to
        // `Role::Meta` AND surface that content (the dropped-content bug: the
        // parser previously only read `message.content`, so this rendered as
        // nothing).
        let line = r#"{"uuid":"s1","type":"system","subtype":"local_command","content":"<local-command-stdout>\nPENDING review created.\n</local-command-stdout>","level":"info","isMeta":false}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Meta);
        assert!(
            msg.flatten_text()
                .as_deref()
                .is_some_and(|text| text.contains("PENDING review created.")),
            "the local_command line's top-level content must be surfaced, not dropped"
        );
    }

    #[test]
    fn forked_skill_launch_line_folds_to_meta_and_surfaces_its_launch_element() {
        // The raw line Claude Code writes when a slash command forks its skill
        // into a BACKGROUND agent (shape taken verbatim from a v2.1.234
        // transcript; only the skill name is a placeholder):
        // the same `type: "system"` / `subtype: "local_command"` line, whose
        // top-level content carries the command's stdout AND a
        // `<forked-skill-launch>` element. That element is the ONLY trace of the
        // launch — the harness starts it, so no `tool_use` block is ever written
        // — and attribution reads it to light the running-subagent indicator, so
        // it must survive parsing intact. Note the absent `promptId`: the line is
        // not a member of the local-command group.
        let line = r#"{"uuid":"s3","type":"system","subtype":"local_command","content":"<local-command-stdout>Running in the background as @example-review-pr</local-command-stdout>\n<forked-skill-launch>{\"agentId\":\"a7046b32df40e1b3e\",\"skillName\":\"example:review-pr\",\"description\":\"/example:review-pr\"}</forked-skill-launch>","level":"info","isMeta":false}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Meta);
        assert_eq!(msg.prompt_id, None);
        let text = msg.flatten_text().expect("the content is surfaced");
        assert!(
            text.contains(r#"<forked-skill-launch>{"agentId":"a7046b32df40e1b3e""#),
            "the forked-skill launch element must reach attribution intact, got {text:?}"
        );
    }

    #[test]
    fn non_unknown_command_informational_subtype_with_top_level_content_stays_contentless() {
        // Guard against surfacing noise: a `type: "system"` / `informational`
        // line whose content is NOT the unknown-command notice (e.g. an
        // `away_summary`-style informational line) also carries a top-level
        // `content`, but Delta does not render it. Only the `local_command`
        // subtype and the unknown-command notice fall back to the top-level
        // `content`; every other system subtype keeps producing empty content and
        // rendering nothing, exactly as before.
        let line = r#"{"uuid":"s2","type":"system","subtype":"informational","content":"you were away","level":"info"}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::System);
        assert!(msg.content.is_empty());
        assert_eq!(msg.flatten_text(), None);
    }

    #[test]
    fn unknown_command_notice_surfaces_its_top_level_content_as_a_system_line() {
        // When the user types a slash command Claude Code does not recognize, it
        // writes a single `type: "system"` / `subtype: "informational"` line whose
        // payload is a TOP-LEVEL `content` string `Unknown command: <command>` —
        // no embedded `message`, no `promptId`. Like a known local command it
        // fires no echo and no `Stop`, so Delta must surface this content (both to
        // render the warning and to let attribution correlate it against the stuck
        // send). The role stays `Role::System`.
        let line = r#"{"uuid":"s3","type":"system","subtype":"informational","content":"Unknown command: /review-pr","level":"warning"}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::System);
        assert_eq!(
            msg.flatten_text().as_deref(),
            Some("Unknown command: /review-pr"),
            "the unknown-command notice's top-level content must be surfaced, not dropped"
        );
    }

    #[test]
    fn local_command_stderr_line_is_meta_even_without_is_meta_flag() {
        let line = r#"{"uuid":"o2","type":"user","promptId":"p1","message":{"role":"user","content":"<local-command-stderr>boom</local-command-stderr>"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Meta);
    }

    #[test]
    fn bare_command_name_line_stays_user_at_parse_time() {
        // The command-name member of a local-command group (e.g. `/review-pr`)
        // carries no structural marker, so the single-line parser cannot tell it
        // from a human prompt. It is folded by the attribution layer instead,
        // which groups it by the caveat's shared `promptId`. Pinning it as
        // `Role::User` here guards against a future content-sniff that would
        // misclassify a human prompt literally beginning with a slash.
        let line = r#"{"uuid":"c1","type":"user","promptId":"p1","message":{"role":"user","content":"/review-pr"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::User);
    }

    #[test]
    fn user_line_merely_mentioning_local_command_markup_stays_user() {
        // A human prompt that contains the marker text mid-line (not as the
        // leading token) is a genuine turn and must not be folded.
        let line = r#"{"uuid":"u4","type":"user","message":{"role":"user","content":"why did <local-command-stdout> appear?"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::User);
    }

    #[test]
    fn api_error_assistant_line_is_flagged_is_api_error() {
        // A turn that ends on a usage/session limit (or any API error) is
        // written as a synthetic assistant line carrying `isApiErrorMessage`.
        // It fires no `Stop` hook and writes no interrupt marker, so the flag
        // is the only turn-end signal — it must surface on the parsed line.
        let line = r#"{"uuid":"e1","type":"assistant","isApiErrorMessage":true,"error":"rate_limit","apiErrorStatus":429,"message":{"role":"assistant","model":"<synthetic>","stop_reason":"stop_sequence","content":[{"type":"text","text":"You've hit your session limit"}]}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Assistant);
        assert!(msg.is_api_error);
        assert_eq!(
            msg.flatten_text().as_deref(),
            Some("You've hit your session limit")
        );
    }

    #[test]
    fn ordinary_assistant_line_is_not_flagged_api_error() {
        let line = r#"{"uuid":"a3","type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"hi"}]}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert!(!msg.is_api_error);
    }

    #[test]
    fn unknown_line_type_parses_as_other() {
        let line = r#"{"uuid":"s1","type":"summary","summary":"x"}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.role, Role::Other);
        assert!(msg.content.is_empty());
    }

    #[test]
    fn relocated_line_is_not_a_message_but_names_its_cwd() {
        // The line Claude Code appends to a transcript it moved to the project
        // directory of a worktree the session entered.
        let line =
            r#"{"type":"relocated","sessionId":"s1","relocatedCwd":"/work/.claude/worktrees/wt"}"#;
        assert!(parse_line(line).unwrap().is_none());
        assert!(matches!(
            parse_line_outcome(line).unwrap(),
            ParsedLine::Relocated { cwd } if cwd == "/work/.claude/worktrees/wt"
        ));
    }

    #[test]
    fn worktree_state_and_pr_link_lines_are_skipped() {
        let worktree_state = r#"{"type":"worktree-state","worktreeSession":{"originalCwd":"/work","worktreePath":"/work/.claude/worktrees/wt","worktreeName":"wt","worktreeBranch":"feature/x","sessionId":"s1","enteredExisting":true},"sessionId":"s1"}"#;
        let pr_link = r#"{"type":"pr-link","sessionId":"s1","prNumber":7,"prUrl":"https://example.com/o/r/pull/7","prRepository":"o/r","timestamp":"2026-01-01T00:00:00Z"}"#;
        for line in [worktree_state, pr_link] {
            assert!(matches!(
                parse_line_outcome(line).unwrap(),
                ParsedLine::Skip
            ));
        }
    }

    #[test]
    fn unknown_top_level_fields_are_ignored() {
        let line = r#"{"uuid":"u2","type":"user","extra":123,"cwd":"/x","message":{"content":"hi","role":"user"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.uuid, MessageUuid::from("u2"));
    }

    #[test]
    fn blank_line_yields_none() {
        assert!(parse_line("   ").unwrap().is_none());
    }

    #[test]
    fn line_without_uuid_is_skipped() {
        let line = r#"{"type":"user","message":{"content":"hi"}}"#;
        assert!(parse_line(line).unwrap().is_none());
    }

    #[test]
    fn assistant_line_extracts_model_cwd_and_git_branch() {
        // The model lives on the embedded message; cwd/gitBranch are top-level.
        let line = r#"{"uuid":"a1","type":"assistant","cwd":"/repo","gitBranch":"feature/x","message":{"role":"assistant","model":"claude-opus-4-8","content":[{"type":"text","text":"hi"}]}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.model.as_deref(), Some("claude-opus-4-8"));
        assert_eq!(msg.cwd.as_deref(), Some("/repo"));
        assert_eq!(msg.git_branch.as_deref(), Some("feature/x"));
        // The duration arrives on a separate line; it is not set here.
        assert_eq!(msg.response_time_ms, None);
    }

    #[test]
    fn user_line_has_no_model_and_metadata_is_optional() {
        // A user line carries no model; absent cwd/gitBranch stay None.
        let line = r#"{"uuid":"u1","type":"user","message":{"role":"user","content":"hi"}}"#;
        let msg = parse_line(line).unwrap().unwrap();
        assert_eq!(msg.model, None);
        assert_eq!(msg.cwd, None);
        assert_eq!(msg.git_branch, None);
    }

    #[test]
    fn turn_duration_system_line_yields_no_message() {
        // The `turn_duration` system line carries the turn's latency but is not
        // itself a message: `parse_line` (message-only) drops it, while the
        // outcome form surfaces the duration for correlation.
        let line = r#"{"uuid":"d1","type":"system","subtype":"turn_duration","durationMs":4221,"timestamp":"2026-01-01T00:00:00Z"}"#;
        assert!(parse_line(line).unwrap().is_none());
        match parse_line_outcome(line).unwrap() {
            ParsedLine::TurnDuration { duration_ms } => assert_eq!(duration_ms, 4221.0),
            other => panic!("expected TurnDuration, got {other:?}"),
        }
    }

    #[test]
    fn turn_duration_is_correlated_onto_its_turn_assistant_message() {
        // A realistic turn tail: the user prompt, the turn's assistant reply, a
        // `stop_hook_summary` system line, then the `turn_duration` line whose
        // latency must attach to that assistant message — not the user line and
        // not the system lines. Mirrors claude's real
        // `assistant → stop_hook_summary → turn_duration` ordering.
        let lines = [
            r#"{"uuid":"u1","type":"user","message":{"role":"user","content":"q"}}"#,
            r#"{"uuid":"a1","type":"assistant","message":{"role":"assistant","model":"claude-opus-4-8","content":[{"type":"text","text":"answer"}]}}"#,
            r#"{"uuid":"s1","type":"system","subtype":"stop_hook_summary","message":{"role":"system","content":"x"}}"#,
            r#"{"uuid":"d1","type":"system","subtype":"turn_duration","durationMs":10167}"#,
        ];
        let mut outcomes: Vec<ParsedLine> = lines
            .iter()
            .map(|l| parse_line_outcome(l).unwrap())
            .collect();
        correlate_turn_durations(&mut outcomes);

        let messages: Vec<&TranscriptMessage> = outcomes
            .iter()
            .filter_map(|o| match o {
                ParsedLine::Message(m) => Some(m.as_ref()),
                _ => None,
            })
            .collect();
        let user = messages
            .iter()
            .find(|m| m.uuid == MessageUuid::from("u1"))
            .unwrap();
        let assistant = messages
            .iter()
            .find(|m| m.uuid == MessageUuid::from("a1"))
            .unwrap();
        assert_eq!(
            assistant.response_time_ms,
            Some(10167.0),
            "duration attaches to the turn's assistant message"
        );
        assert_eq!(
            user.response_time_ms, None,
            "the user line is not the turn's assistant message"
        );
    }

    #[test]
    fn each_turns_duration_attaches_to_its_own_turns_assistant() {
        // Two complete turns in one window: each `turn_duration` must stamp the
        // assistant of its OWN turn (the nearest preceding assistant), never
        // bleed onto the other turn's reply.
        let lines = [
            r#"{"uuid":"u1","type":"user","message":{"role":"user","content":"q1"}}"#,
            r#"{"uuid":"a1","type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"r1"}]}}"#,
            r#"{"uuid":"d1","type":"system","subtype":"turn_duration","durationMs":1000}"#,
            r#"{"uuid":"u2","type":"user","message":{"role":"user","content":"q2"}}"#,
            r#"{"uuid":"a2","type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"r2"}]}}"#,
            r#"{"uuid":"d2","type":"system","subtype":"turn_duration","durationMs":2000}"#,
        ];
        let mut outcomes: Vec<ParsedLine> = lines
            .iter()
            .map(|l| parse_line_outcome(l).unwrap())
            .collect();
        correlate_turn_durations(&mut outcomes);

        let by_uuid = |uuid: &str| {
            outcomes
                .iter()
                .find_map(|o| match o {
                    ParsedLine::Message(m) if m.uuid == MessageUuid::from(uuid) => Some(m.as_ref()),
                    _ => None,
                })
                .unwrap()
        };
        assert_eq!(by_uuid("a1").response_time_ms, Some(1000.0));
        assert_eq!(by_uuid("a2").response_time_ms, Some(2000.0));
    }

    #[test]
    fn turn_duration_with_no_preceding_assistant_is_a_silent_no_op() {
        // A `turn_duration` whose turn has no assistant message in the window
        // (e.g. the assistant line is below the read cursor, or the turn ended
        // before any assistant line) must not panic walking past the start and
        // must not mis-attach to a user/system line. It simply drops.
        let lines = [
            r#"{"uuid":"u1","type":"user","message":{"role":"user","content":"q"}}"#,
            r#"{"uuid":"d1","type":"system","subtype":"turn_duration","durationMs":4221}"#,
        ];
        let mut outcomes: Vec<ParsedLine> = lines
            .iter()
            .map(|l| parse_line_outcome(l).unwrap())
            .collect();
        correlate_turn_durations(&mut outcomes);

        let user = outcomes
            .iter()
            .find_map(|o| match o {
                ParsedLine::Message(m) => Some(m.as_ref()),
                _ => None,
            })
            .unwrap();
        assert_eq!(
            user.response_time_ms, None,
            "no assistant precedes the duration, so it attaches to nothing"
        );
    }

    #[test]
    fn an_assistant_turn_without_a_duration_line_keeps_response_time_none() {
        // An interrupted/in-progress turn whose `turn_duration` line has not been
        // written yet leaves the assistant's `response_time_ms` as None — the
        // correlation only stamps a message when a duration actually exists.
        let lines = [
            r#"{"uuid":"u1","type":"user","message":{"role":"user","content":"q"}}"#,
            r#"{"uuid":"a1","type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"r"}]}}"#,
        ];
        let mut outcomes: Vec<ParsedLine> = lines
            .iter()
            .map(|l| parse_line_outcome(l).unwrap())
            .collect();
        correlate_turn_durations(&mut outcomes);

        let assistant = outcomes
            .iter()
            .find_map(|o| match o {
                ParsedLine::Message(m) if m.role == Role::Assistant => Some(m.as_ref()),
                _ => None,
            })
            .unwrap();
        assert_eq!(assistant.response_time_ms, None);
    }
}
