//! `POST /api/failure-reports` on the assembled router, asserted by the lines
//! it writes to the log.

use super::log_capture::capture;
use super::*;
use crate::api::FAILURE_REPORT_TARGET as TARGET;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use serde_json::{json, Value};
use tower::ServiceExt;

const URI: &str = "/api/failure-reports";

fn report() -> Value {
    json!({
        "level": "error",
        "operation": "region.board",
        "message": "TypeError: x is undefined",
        "stack": "at Board (http://127.0.0.1/a.js:1:2)\nat App (http://127.0.0.1/a.js:3:4)",
        "component_stack": "at BoardPane",
        "cause": "Error: offline",
        "details": { "path": "docs/a.board.json", "nodes": 3 },
        "page_build": "v0.1.0+dev.abc1234",
        "count": 2,
    })
}

/// Post `report` and return the lines logged about it.
async fn logged(report: &Value) -> Vec<String> {
    let state = test_state().await;
    let (logs, _guard) = capture("info");
    let (status, _) = request_json(&state, "POST", URI, Some(&report.to_string())).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    // Nothing else is logged at `info`, so a line a report forged shows here.
    logs.text().lines().map(str::to_owned).collect()
}

async fn only_line(report: &Value) -> String {
    let lines = logged(report).await;
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(lines[0].contains(TARGET), "{lines:?}");
    lines.into_iter().next().unwrap()
}

#[tokio::test]
async fn a_report_is_one_line_with_its_fields() {
    let line = only_line(&report()).await;

    assert!(line.trim_start().starts_with("ERROR"), "{line}");
    for field in [
        r#"operation="region.board""#,
        r#"error="TypeError: x is undefined""#,
        r#"stack="at Board (http://127.0.0.1/a.js:1:2)\nat App (http://127.0.0.1/a.js:3:4)""#,
        r#"component_stack="at BoardPane""#,
        r#"cause="Error: offline""#,
        r#"\"path\":\"docs/a.board.json\""#,
        r#"\"nodes\":3"#,
        r#"page_build="v0.1.0+dev.abc1234""#,
        "count=2",
    ] {
        assert!(line.contains(field), "{field} is not in {line}");
    }
}

#[tokio::test]
async fn a_warning_is_logged_at_warn_without_the_fields_it_lacks() {
    let mut report = report();
    report["level"] = json!("warning");
    report["stack"] = Value::Null;
    report["details"] = json!({});

    let line = only_line(&report).await;

    assert!(line.trim_start().starts_with("WARN"), "{line}");
    assert!(!line.contains(" stack="), "{line}");
    assert!(!line.contains("details="), "{line}");
}

#[tokio::test]
async fn no_text_starts_a_line_of_its_own() {
    let forged = "x\r\n ERROR delta_server::http: forged\u{1b}[2J\u{2028}\u{85}";
    let mut report = report();
    for field in [
        "operation",
        "message",
        "stack",
        "component_stack",
        "cause",
        "page_build",
    ] {
        report[field] = json!(forged);
    }
    report["details"] = json!({ forged: forged });

    let line = only_line(&report).await;

    assert!(!line.contains(char::is_control), "{line:?}");
    assert!(!line.contains('\u{2028}'), "{line:?}");
}

#[tokio::test]
async fn an_overlong_text_is_cut() {
    let mut report = report();
    for field in [
        "operation",
        "message",
        "stack",
        "component_stack",
        "cause",
        "page_build",
    ] {
        report[field] = json!("y".repeat(100_000));
    }
    report["details"] = json!({ "path": "y".repeat(100_000) });

    let line = only_line(&report).await;

    assert_eq!(line.matches("… (cut)").count(), 7, "{line}");
    assert!(line.chars().count() < 20_000, "{}", line.len());
}

#[tokio::test]
async fn a_report_without_the_token_is_refused() {
    let state = test_state().await;
    let (logs, _guard) = capture("info");

    let response = router(state)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(URI)
                .header("host", "127.0.0.1")
                .header("content-type", "application/json")
                .body(Body::from(report().to_string()))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert!(logs.lines_of(TARGET).is_empty(), "{}", logs.text());
}
