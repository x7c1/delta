//! Every answer of the declared endpoints is `Cache-Control: no-store`, whoever
//! gives it: a handler, or a guard in front of it.
//!
//! The `304` case is with the board it revalidates, in `boards::browser`; the
//! built frontend's own caching is in `static_web`.

use super::*;
use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use tower::ServiceExt;

/// Sends a loopback `GET` with the given extra headers, and asserts its status
/// and that the answer may not be stored.
async fn assert_not_stored(uri: &str, headers: &[(&str, &str)], status: StatusCode) {
    let mut request = Request::builder().uri(uri).header("host", "127.0.0.1");
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let response = router(test_state().await)
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), status, "{uri}");
    let cache_control: Vec<_> = response
        .headers()
        .get_all(header::CACHE_CONTROL)
        .iter()
        .collect();
    assert_eq!(cache_control, ["no-store"], "{uri}");
}

#[tokio::test]
async fn a_successful_answer_is_not_stored() {
    let bearer = bearer();
    let authorized = [("authorization", bearer.as_str())];
    assert_not_stored("/api/providers", &authorized, StatusCode::OK).await;
}

#[tokio::test]
async fn an_error_a_handler_returns_is_not_stored() {
    let bearer = bearer();
    let authorized = [("authorization", bearer.as_str())];
    let uri = "/api/sessions/sess-none/boards";
    assert_not_stored(uri, &authorized, StatusCode::NOT_FOUND).await;
}

#[tokio::test]
async fn a_guards_refusal_is_not_stored() {
    // The bearer guard, the board guard and the origin guard in turn.
    assert_not_stored("/api/providers", &[], StatusCode::UNAUTHORIZED).await;
    assert_not_stored("/board/boards", &[], StatusCode::UNAUTHORIZED).await;
    let foreign = [("origin", "https://evil.example")];
    assert_not_stored("/health", &foreign, StatusCode::FORBIDDEN).await;
}
