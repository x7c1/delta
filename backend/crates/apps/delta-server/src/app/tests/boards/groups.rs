//! The groups of a board through both board APIs: the agent's `/board/*` and
//! the browser's `/api/sessions/{id}/board`.

use super::surface::surfaces;
use super::*;

#[tokio::test]
async fn both_apis_put_a_lane_a_node_and_a_group_in_a_group_and_read_them_back() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    for surface in surfaces(&state, cwd.path()).await {
        board_file_at(cwd.path(), "a.board.json", "b-a", "A");
        let (status, body) = surface
            .apply(
                &state,
                serde_json::json!([
                    { "op": "add-node", "id": "api", "label": "API" },
                    { "op": "add-lane", "id": "shop", "label": "Shop" },
                    { "op": "add-group", "id": "subnet", "label": "Subnet" },
                    { "op": "add-group", "id": "vpc", "label": "VPC" },
                    { "op": "set-group", "id": "subnet", "group": "vpc" },
                    { "op": "set-lane", "id": "shop", "group": "vpc" },
                    { "op": "set-node", "id": "api", "group": "vpc" },
                    { "op": "add-node", "id": "db", "label": "DB", "group": "subnet" },
                ]),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            body["applied"][2],
            serde_json::json!({ "kind": "group-added", "id": "subnet" })
        );
        let board = surface.read(&state).await;
        assert_eq!(board, body["board"]);
        assert_eq!(
            board["groups"],
            serde_json::json!([
                { "id": "subnet", "label": "Subnet", "group": "vpc" },
                { "id": "vpc", "label": "VPC", "group": null },
            ])
        );
        assert_eq!(
            board["lanes"],
            serde_json::json!([{ "id": "shop", "label": "Shop", "group": "vpc" }])
        );
        assert_eq!(
            board["nodes"],
            serde_json::json!([
                { "id": "api", "label": "API", "note": null, "lane": null, "group": "vpc" },
                { "id": "db", "label": "DB", "note": null, "lane": null, "group": "subnet" },
            ])
        );

        let (status, body) = surface
            .apply(
                &state,
                serde_json::json!([
                    { "op": "remove-group", "id": "subnet" },
                    { "op": "set-node", "id": "db", "lane": "shop" },
                    { "op": "remove-lane", "id": "shop" },
                    { "op": "remove-group", "id": "vpc" },
                ]),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            body["applied"],
            serde_json::json!([
                {
                    "kind": "group-removed", "id": "subnet",
                    "nodes": ["db"], "lanes": [], "groups": [], "group": "vpc",
                },
                { "kind": "node-set", "id": "db" },
                { "kind": "lane-removed", "id": "shop", "nodes": ["db"], "group": "vpc" },
                {
                    "kind": "group-removed", "id": "vpc",
                    "nodes": ["api", "db"], "lanes": [], "groups": [], "group": null,
                },
            ])
        );
        assert_eq!(body["board"]["groups"], serde_json::json!([]));
    }
}

#[tokio::test]
async fn both_apis_refuse_a_group_operation_with_its_kind() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    for surface in surfaces(&state, cwd.path()).await {
        board_file_at(cwd.path(), "a.board.json", "b-a", "A");
        let before = read(cwd.path().join("a.board.json"));
        for (refused, kind) in [
            (
                serde_json::json!({ "op": "add-group", "id": "vpc", "label": "Again" }),
                "duplicate_group",
            ),
            (
                serde_json::json!({ "op": "remove-group", "id": "ghost" }),
                "unknown_group",
            ),
            (
                serde_json::json!({ "op": "add-lane", "label": "Shop", "group": "ghost" }),
                "unknown_group",
            ),
            (
                serde_json::json!({ "op": "set-group", "id": "vpc", "group": "subnet" }),
                "group_cycle",
            ),
            (
                serde_json::json!({
                    "op": "add-node", "label": "API", "lane": "shop", "group": "vpc",
                }),
                "two_containers",
            ),
            (
                serde_json::json!({
                    "op": "add-lane", "label": "Till", "group": "subnet", "before": "shop",
                }),
                "lane_not_sibling",
            ),
            (
                serde_json::json!({
                    "op": "add-group", "label": "Edge", "before": "subnet",
                }),
                "group_not_sibling",
            ),
        ] {
            let ops = serde_json::json!([
                { "op": "add-group", "id": "vpc", "label": "VPC" },
                { "op": "add-group", "id": "subnet", "label": "Subnet", "group": "vpc" },
                { "op": "add-lane", "id": "shop", "label": "Shop", "group": "vpc" },
                refused,
            ]);
            let (status, body) = surface.apply(&state, ops).await;
            assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
            assert_eq!(body["code"], "board_ops_refused");
            assert_eq!(body["kind"], kind, "{body}");
            assert_eq!(body["index"], 3);
            assert_eq!(read(cwd.path().join("a.board.json")), before);
        }
    }
}

#[tokio::test]
async fn a_board_file_breaking_a_rule_about_groups_is_unreadable() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    std::fs::write(
        cwd.path().join("a.board.json"),
        r#"{"delta-board": 1, "id": "b-a", "title": "A",
            "groups": [{"id": "x", "label": "X", "group": "x"}], "nodes": [], "edges": []}"#,
    )
    .unwrap();
    for surface in surfaces(&state, cwd.path()).await {
        let (status, body) = surface.apply(&state, serde_json::json!([])).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(body["code"], "board_unreadable");
        assert_eq!(body["kind"], "invalid_board");
    }
}

#[tokio::test]
async fn group_changes_are_recorded_and_told_to_the_agent() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let [agent, person] = surfaces(&state, cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let (status, body) = person
        .apply(
            &state,
            serde_json::json!([
                { "op": "add-group", "id": "vpc", "label": "VPC" },
                { "op": "add-lane", "id": "shop", "label": "Shop" },
                { "op": "add-node", "id": "api", "label": "API", "lane": "shop" },
                { "op": "set-node", "id": "api", "group": "vpc" },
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
            "kind": "group-added",
            "group": { "id": "vpc", "label": "VPC" },
            "outer": null,
        })
    );
    let moved = &body["changes"][3]["op"];
    assert_eq!(
        moved["lane"],
        serde_json::json!({
            "change": "moved",
            "from": { "id": "shop", "label": "Shop" },
            "to": null,
        })
    );
    assert_eq!(
        moved["group"],
        serde_json::json!({
            "change": "moved",
            "from": null,
            "to": { "id": "vpc", "label": "VPC" },
        })
    );
}
