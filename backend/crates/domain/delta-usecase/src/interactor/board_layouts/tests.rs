//! Board-layout use-case tests.

use delta_model::BoardId;
use serde_json::json;

use super::{MAX_BOARD_LAYOUT_BYTES, MAX_BOARD_LAYOUT_ENGINE_BYTES};
use crate::interactor::testing::*;
use crate::Error;

fn board() -> BoardId {
    BoardId::from("b-1")
}

/// A saved layout is returned as given, and a second save replaces it.
#[tokio::test]
async fn save_then_read_returns_the_last_layout_saved() {
    let ix = interactor();
    assert!(ix.board_layout(&board()).await.unwrap().is_none());

    ix.save_board_layout(
        &board(),
        "elk-layered/1",
        &json!({ "nodes": { "n-1": [0, 0] } }),
    )
    .await
    .unwrap();
    ix.save_board_layout(&board(), "elk-layered/2", &json!({ "nodes": {} }))
        .await
        .unwrap();

    let kept = ix.board_layout(&board()).await.unwrap().unwrap();
    assert_eq!(kept.engine, "elk-layered/2");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&kept.layout).unwrap(),
        json!({ "nodes": {} })
    );
    assert!(ix
        .board_layout(&BoardId::from("b-2"))
        .await
        .unwrap()
        .is_none());
}

/// Only a JSON object is kept: the layout is the pane's, but a bare value
/// cannot be one.
#[tokio::test]
async fn a_layout_that_is_not_an_object_is_refused() {
    let ix = interactor();
    for layout in [json!([]), json!("x"), json!(1), json!(null)] {
        let err = ix
            .save_board_layout(&board(), "elk-layered/1", &layout)
            .await
            .expect_err("a non-object is refused");
        assert!(matches!(err, Error::InvalidBoardLayout(_)), "got {err:?}");
    }
    assert!(ix.board_layout(&board()).await.unwrap().is_none());
}

/// A layout over the limit is refused; one at it is kept.
#[tokio::test]
async fn a_layout_over_the_limit_is_refused() {
    let ix = interactor();
    // `{"p":"…"}` is 8 bytes around the string.
    let at_limit = json!({ "p": "x".repeat(MAX_BOARD_LAYOUT_BYTES - 8) });
    assert_eq!(at_limit.to_string().len(), MAX_BOARD_LAYOUT_BYTES);
    ix.save_board_layout(&board(), "elk-layered/1", &at_limit)
        .await
        .unwrap();

    let over = json!({ "p": "x".repeat(MAX_BOARD_LAYOUT_BYTES - 7) });
    let err = ix
        .save_board_layout(&board(), "elk-layered/1", &over)
        .await
        .expect_err("a layout over the limit is refused");
    assert!(matches!(err, Error::InvalidBoardLayout(_)), "got {err:?}");
}

/// The engine names the layout, so it must be there and short.
#[tokio::test]
async fn a_blank_or_long_engine_is_refused() {
    let ix = interactor();
    let long = "e".repeat(MAX_BOARD_LAYOUT_ENGINE_BYTES + 1);
    for engine in ["", "  ", long.as_str()] {
        let err = ix
            .save_board_layout(&board(), engine, &json!({}))
            .await
            .expect_err("the engine is refused");
        assert!(matches!(err, Error::InvalidBoardLayout(_)), "got {err:?}");
    }
}
