//! The board pane's kept layouts: `GET` and `PUT /api/boards/{board_id}/layout`.

use super::*;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use delta_usecase::MAX_BOARD_LAYOUT_BYTES;
use serde_json::json;
use tower::ServiceExt;

const LAYOUT_URI: &str = "/api/boards/b-1/layout";

fn save_body(engine: &str, layout: serde_json::Value) -> String {
    json!({ "engine": engine, "layout": layout }).to_string()
}

#[tokio::test]
async fn a_saved_layout_is_read_back_and_a_second_save_replaces_it() {
    let state = test_state().await;
    let first = json!({ "nodes": { "n-1": { "x": 16, "y": 16 } } });

    let (status, body) = request_json(
        &state,
        "PUT",
        LAYOUT_URI,
        Some(&save_body("elk-layered/1", first.clone())),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(body, serde_json::Value::Null, "a save answers no body");

    let (status, body) = request_json(&state, "GET", LAYOUT_URI, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["engine"], "elk-layered/1");
    assert_eq!(body["layout"], first);
    assert!(body["updated_at"].as_str().is_some_and(|at| !at.is_empty()));

    let second = json!({ "nodes": {} });
    let (status, _) = request_json(
        &state,
        "PUT",
        LAYOUT_URI,
        Some(&save_body("elk-layered/2", second.clone())),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, body) = request_json(&state, "GET", LAYOUT_URI, None).await;
    assert_eq!(body["engine"], "elk-layered/2");
    assert_eq!(body["layout"], second);
}

#[tokio::test]
async fn a_board_with_no_kept_layout_is_not_found() {
    let state = test_state().await;
    let (status, body) = request_json(&state, "GET", "/api/boards/b-unknown/layout", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["error"]
        .as_str()
        .is_some_and(|e| e.contains("b-unknown")));
}

#[tokio::test]
async fn an_invalid_board_id_is_refused() {
    let state = test_state().await;
    let (status, body) = request_json(&state, "GET", "/api/boards/Not_An_Id/layout", None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["error"]
        .as_str()
        .is_some_and(|e| e.contains("Not_An_Id")));

    let (status, body) = request_json(
        &state,
        "PUT",
        "/api/boards/Not_An_Id/layout",
        Some(&save_body("elk-layered/1", json!({}))),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["error"].is_string(), "the /api error body: {body}");
}

#[tokio::test]
async fn a_layout_that_is_not_an_object_is_refused() {
    let state = test_state().await;
    for layout in [json!([]), json!("layout"), json!(3), json!(null)] {
        let (status, body) = request_json(
            &state,
            "PUT",
            LAYOUT_URI,
            Some(&save_body("elk-layered/1", layout.clone())),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{layout}");
        assert!(
            body["error"].as_str().is_some_and(|e| e.contains("object")),
            "the /api error body names the rule: {body}"
        );
    }
    let (status, _) = request_json(&state, "GET", LAYOUT_URI, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "nothing was kept");
}

#[tokio::test]
async fn an_oversized_layout_is_refused() {
    let state = test_state().await;
    let layout = json!({ "p": "x".repeat(MAX_BOARD_LAYOUT_BYTES) });
    let (status, body) = request_json(
        &state,
        "PUT",
        LAYOUT_URI,
        Some(&save_body("elk-layered/1", layout)),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(
        body["error"].as_str().is_some_and(|e| e.contains("limit")),
        "the /api error body names the limit: {body}"
    );
    let (status, _) = request_json(&state, "GET", LAYOUT_URI, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "nothing was kept");
}

#[tokio::test]
async fn a_body_over_the_request_limit_is_refused_as_too_large() {
    let state = test_state().await;
    let layout = json!({ "p": "x".repeat(3 * 1024 * 1024) });
    let (status, _) = request_json(
        &state,
        "PUT",
        LAYOUT_URI,
        Some(&save_body("elk-layered/1", layout)),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn both_routes_refuse_a_missing_or_wrong_bearer_token() {
    let state = test_state().await;
    for authorization in [None, Some("Bearer not-the-token")] {
        for (method, body) in [
            ("GET", Body::empty()),
            ("PUT", Body::from(save_body("elk-layered/1", json!({})))),
        ] {
            let mut request = Request::builder()
                .header("host", "127.0.0.1")
                .header("content-type", "application/json")
                .method(method)
                .uri(LAYOUT_URI);
            if let Some(authorization) = authorization {
                request = request.header("authorization", authorization);
            }
            let response = router(state.clone())
                .oneshot(request.body(body).unwrap())
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "{method} with {authorization:?}"
            );
        }
    }
    let (status, _) = request_json(&state, "GET", LAYOUT_URI, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "no refused save was kept");
}
