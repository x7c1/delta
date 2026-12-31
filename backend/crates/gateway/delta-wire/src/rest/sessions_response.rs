//! Response for `GET /api/sessions`.

use serde::Serialize;
use ts_rs::TS;

use crate::rest::session_list_item::WireSessionListItem;

/// Response for `GET /api/sessions`: one page of sessions, open-first (every
/// live session, in the order they were opened, oldest first, then the
/// closed ones,
/// most-recently-active first),
/// plus the cursor to fetch the following page. The first page carries the whole
/// live group; the cursor walks the closed ones.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "SessionsResponse")]
pub struct WireSessionsResponse {
    pub sessions: Vec<WireSessionListItem>,
    /// An opaque token to fetch the next page (echo it back as the `cursor`
    /// query parameter), or `null` when this is the last page.
    pub next_cursor: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::testing;

    #[test]
    fn a_page_serializes_with_the_rest_field_names() {
        let mut listing = testing::listing();
        listing.session.transcript_path = Some("/tmp/t.jsonl".into());
        listing.session.title = Some("title".into());
        assert_eq!(
            serde_json::to_value(WireSessionsResponse {
                sessions: vec![listing.into()],
                next_cursor: Some("abc".into()),
            })
            .unwrap(),
            serde_json::json!({
                "sessions": [{
                    "session": {
                        "id": "sess-1",
                        "cwd": "/work",
                        "transcript_path": "/tmp/t.jsonl",
                        "title": "title",
                        "status": "active",
                        "created_at": "2026-01-01T00:00:00Z",
                        "opened_at": "2026-01-01T00:00:00.000Z",
                        "branch_at_launch": null,
                        "repo_root": null,
                        "repository_display_name": null,
                        "provider": "claude",
                        "provider_session_id": null,
                        "provider_thread_id": null,
                        "pull_request_number": null,
                        "failure_reason": null,
                        "closed_reason": null,
                    },
                    "open": true,
                    "pane_starting": false,
                    "hooks_unreachable": false,
                    "agent_settings_confirmation": null,
                    "main_thread_id": 1,
                    "threads": [{
                        "id": 1,
                        "session_id": "sess-1",
                        "title": "main",
                        "parent_thread_id": null,
                        "root_message_uuid": null,
                        "locator_quote": null,
                        "created_at": "2026-01-01T00:00:00Z",
                        "last_activity_at": null,
                    }],
                    "last_activity_at": null,
                    "turn": { "state": "idle", "send_id": null, "thread_id": null },
                    "running_subagents": [],
                }],
                "next_cursor": "abc",
            }),
        );
    }
}
