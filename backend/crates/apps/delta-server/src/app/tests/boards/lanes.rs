//! The lanes of a board through both board APIs: the agent's `/board/*` and
//! the browser's `/api/sessions/{id}/board`.

use super::*;

/// One of the two board APIs: where it reads a board, and the header that
/// opens it.
struct Surface {
    base: &'static str,
    authorization: String,
}

/// A session working in `cwd`, and both APIs onto its boards.
async fn surfaces(state: &AppState, cwd: &Path) -> [Surface; 2] {
    let token = session_in(state, "sess-a", cwd).await;
    [
        Surface {
            base: "/board/board",
            authorization: format!("Bearer {token}"),
        },
        Surface {
            base: "/api/sessions/sess-a/board",
            authorization: bearer(),
        },
    ]
}

impl Surface {
    async fn apply(
        &self,
        state: &AppState,
        ops: serde_json::Value,
    ) -> (StatusCode, serde_json::Value) {
        let uri = format!("{}/ops?path=a.board.json", self.base);
        let body = Some(serde_json::json!({ "ops": ops }));
        send(state, Some(&self.authorization), "POST", &uri, body).await
    }

    async fn read(&self, state: &AppState) -> serde_json::Value {
        let uri = format!("{}?path=a.board.json", self.base);
        let (status, body) = send(state, Some(&self.authorization), "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["board"].clone()
    }
}

#[tokio::test]
async fn both_apis_add_lanes_and_nodes_in_them_and_read_them_back() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    for surface in surfaces(&state, cwd.path()).await {
        board_file_at(cwd.path(), "a.board.json", "b-a", "A");
        let (status, body) = surface
            .apply(
                &state,
                serde_json::json!([
                    { "op": "add-lane", "id": "depot", "label": "Depot" },
                    { "op": "add-lane", "id": "shop", "label": "Shop", "before": "depot" },
                    { "op": "add-node", "id": "pack", "label": "Pack", "lane": "shop" },
                    { "op": "add-node", "id": "idea", "label": "Idea" },
                ]),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            body["applied"][0],
            serde_json::json!({ "kind": "lane-added", "id": "depot" })
        );
        let board = surface.read(&state).await;
        assert_eq!(board, body["board"]);
        assert_eq!(
            board["lanes"],
            serde_json::json!([
                { "id": "shop", "label": "Shop" },
                { "id": "depot", "label": "Depot" },
            ])
        );
        assert_eq!(board["nodes"][0]["lane"], "shop");
        assert_eq!(board["nodes"][1]["lane"], serde_json::Value::Null);

        let (status, body) = surface
            .apply(
                &state,
                serde_json::json!([
                    { "op": "set-lane", "id": "shop", "before": null },
                    { "op": "remove-lane", "id": "shop" },
                ]),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            body["applied"],
            serde_json::json!([
                { "kind": "lane-set", "id": "shop" },
                { "kind": "lane-removed", "id": "shop", "nodes": ["pack"] },
            ])
        );
        assert_eq!(body["board"]["nodes"][0]["lane"], serde_json::Value::Null);
    }
}

#[tokio::test]
async fn both_apis_refuse_a_lane_operation_with_its_kind() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    for surface in surfaces(&state, cwd.path()).await {
        board_file_at(cwd.path(), "a.board.json", "b-a", "A");
        let before = read(cwd.path().join("a.board.json"));
        for (refused, kind) in [
            (
                serde_json::json!({ "op": "add-lane", "id": "shop", "label": "Again" }),
                "duplicate_lane",
            ),
            (
                serde_json::json!({ "op": "remove-lane", "id": "ghost" }),
                "unknown_lane",
            ),
            (
                serde_json::json!({ "op": "add-node", "label": "Pack", "lane": "ghost" }),
                "unknown_lane",
            ),
        ] {
            let ops = serde_json::json!([
                { "op": "add-lane", "id": "shop", "label": "Shop" },
                refused,
            ]);
            let (status, body) = surface.apply(&state, ops).await;
            assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
            assert_eq!(body["code"], "board_ops_refused");
            assert_eq!(body["kind"], kind);
            assert_eq!(body["index"], 1);
            assert_eq!(read(cwd.path().join("a.board.json")), before);
        }
    }
}

#[tokio::test]
async fn lane_changes_are_recorded_and_told_to_the_agent() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let [agent, person] = surfaces(&state, cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let (status, body) = person
        .apply(
            &state,
            serde_json::json!([
                { "op": "add-lane", "id": "shop", "label": "Shop" },
                { "op": "add-node", "id": "pack", "label": "Pack" },
                { "op": "set-node", "id": "pack", "lane": "shop" },
            ]),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let uri = format!("{}/changes?path=a.board.json", agent.base);
    let (status, body) = send(&state, Some(&agent.authorization), "GET", &uri, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["changes"][0]["op"],
        serde_json::json!({
            "kind": "lane-added",
            "lane": { "id": "shop", "label": "Shop" },
            "before": null,
        })
    );
    assert_eq!(
        body["changes"][2]["op"]["lane"],
        serde_json::json!({
            "change": "moved",
            "from": null,
            "to": { "id": "shop", "label": "Shop" },
        })
    );
}
