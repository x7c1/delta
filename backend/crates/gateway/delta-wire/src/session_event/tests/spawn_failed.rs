//! A session whose launch failed, one still preparing to launch, and one
//! waiting for the user before its agent starts.

use super::*;

/// The watchdog-shaped producers name no cause, so the `reason` key is
/// absent rather than `null`.
#[test]
fn spawn_failed_serializes_with_id_and_pane_token() {
    assert_eq!(
        json(&WireSessionEvent::SpawnFailed {
            session_id: "sess-1".into(),
            pane_token: Some("delta-1".into()),
            reason: None,
            cancelled: false,
        }),
        serde_json::json!({
            "kind": "spawn_failed",
            "session_id": "sess-1",
            "pane_token": "delta-1",
            "cancelled": false,
        }),
    );
}

/// An adapter-backed (Codex) launch has no pane, so the key is absent
/// rather than an invented name: the session id is what a client keys on.
#[test]
fn spawn_failed_omits_the_pane_token_for_an_adapter_backed_launch() {
    assert_eq!(
        json(&WireSessionEvent::SpawnFailed {
            session_id: "sess-1".into(),
            pane_token: None,
            reason: Some("agent error: codex is not installed".into()),
            cancelled: false,
        }),
        serde_json::json!({
            "kind": "spawn_failed",
            "session_id": "sess-1",
            "reason": "agent error: codex is not installed",
            "cancelled": false,
        }),
    );
}

/// A failed launch preparation *does* know why, and that message is the
/// only place it can still reach the user — the send was accepted long
/// before the failure, so there is no error response to carry it.
#[test]
fn spawn_failed_carries_the_launch_failure_reason_when_known() {
    assert_eq!(
        json(&WireSessionEvent::SpawnFailed {
            session_id: "sess-1".into(),
            pane_token: Some("delta-1".into()),
            reason: Some("git error: worktree add failed".into()),
            cancelled: false,
        }),
        serde_json::json!({
            "kind": "spawn_failed",
            "session_id": "sess-1",
            "pane_token": "delta-1",
            "reason": "git error: worktree add failed",
            "cancelled": false,
        }),
    );
}

/// A launch the user cancelled ends in the same frame as a broken one, so
/// `cancelled` is the only thing that tells them apart — a client that
/// words a requested cancel neutrally reads the flag, never the prose.
#[test]
fn spawn_failed_marks_a_launch_the_user_cancelled() {
    assert_eq!(
        json(&WireSessionEvent::SpawnFailed {
            session_id: "sess-1".into(),
            pane_token: Some("delta-1".into()),
            reason: Some("closed while starting".into()),
            cancelled: true,
        }),
        serde_json::json!({
            "kind": "spawn_failed",
            "session_id": "sess-1",
            "pane_token": "delta-1",
            "reason": "closed while starting",
            "cancelled": true,
        }),
    );
}

/// A preparing session's clone progress carries the repository and git's own
/// phase; a phase git reports no percentage for leaves the key out.
#[test]
fn preparation_progress_serializes_with_the_phase_and_an_optional_percent() {
    assert_eq!(
        json(&WireSessionEvent::PreparationProgress {
            session_id: "sess-1".into(),
            repo_owner: "x7c1".into(),
            repo_name: "delta".into(),
            phase: "Receiving objects".into(),
            percent: Some(45),
        }),
        serde_json::json!({
            "kind": "preparation_progress",
            "session_id": "sess-1",
            "repo_owner": "x7c1",
            "repo_name": "delta",
            "phase": "Receiving objects",
            "percent": 45,
        }),
    );
    assert_eq!(
        json(&WireSessionEvent::PreparationProgress {
            session_id: "sess-1".into(),
            repo_owner: "x7c1".into(),
            repo_name: "delta".into(),
            phase: "Counting objects".into(),
            percent: None,
        }),
        serde_json::json!({
            "kind": "preparation_progress",
            "session_id": "sess-1",
            "repo_owner": "x7c1",
            "repo_name": "delta",
            "phase": "Counting objects",
        }),
    );
}

/// A preparing session leaving `preparing` names the session alone.
#[test]
fn preparation_finished_serializes_with_the_session_alone() {
    assert_eq!(
        json(&WireSessionEvent::PreparationFinished {
            session_id: "sess-1".into(),
        }),
        serde_json::json!({
            "kind": "preparation_finished",
            "session_id": "sess-1",
        }),
    );
}

/// A session waiting for its branch's agent settings carries the branch, the
/// commit to confirm and the diff, nested as the session list carries them.
#[test]
fn agent_settings_confirmation_required_serializes_with_the_diff() {
    assert_eq!(
        json(&WireSessionEvent::AgentSettingsConfirmationRequired {
            session_id: "sess-1".into(),
            confirmation: crate::rest::WireAgentSettingsConfirmation {
                branch: "feature".into(),
                commit: "4f1c2e".into(),
                agent_config_changes: vec![crate::rest::WireAgentConfigChange {
                    path: ".claude/settings.json".into(),
                    diff: "@@\n-a\n+b".into(),
                    diff_truncated: false,
                }],
            },
        }),
        serde_json::json!({
            "kind": "agent_settings_confirmation_required",
            "session_id": "sess-1",
            "confirmation": {
                "branch": "feature",
                "commit": "4f1c2e",
                "agent_config_changes": [
                    { "path": ".claude/settings.json", "diff": "@@\n-a\n+b", "diff_truncated": false }
                ],
            },
        }),
    );
}
