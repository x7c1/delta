//! `GET` and `DELETE /api/storage/delta-clones`, and
//! `GET /api/storage/delta-clones/sizes` — Delta's clones under its home:
//! listing them, their sizes, and removing one the user confirmed.

use axum::extract::State;
use axum::Json;

use delta_wire::rest::{
    WireRemoveDeltaCloneRequest, WireRemoveDeltaCloneResponse, WireStorageDeltaClone,
    WireStorageDeltaCloneSize, WireStorageDeltaCloneSizesResponse, WireStorageDeltaClonesResponse,
};

use super::ApiError;
use crate::state::AppState;

/// `GET /api/storage/delta-clones` — every clone under Delta's home, sorted
/// by path, with why removing it now would keep it and what erasing
/// everything would do to it. Infallible today (a clone git cannot check is
/// reported kept, as failed); the `Result` keeps the handler's shape with its
/// siblings.
pub(crate) async fn list_delta_clones(
    State(state): State<AppState>,
) -> Result<Json<WireStorageDeltaClonesResponse>, ApiError> {
    let clones = state
        .interactor()
        .list_delta_home_clones()
        .await
        .into_iter()
        .map(WireStorageDeltaClone::from)
        .collect();
    Ok(Json(WireStorageDeltaClonesResponse { clones }))
}

/// `GET /api/storage/delta-clones/sizes` — the size on disk of every clone
/// under Delta's home, sorted by path; a size that cannot be read carries its
/// error instead.
pub(crate) async fn list_delta_clone_sizes(
    State(state): State<AppState>,
) -> Result<Json<WireStorageDeltaCloneSizesResponse>, ApiError> {
    let sizes = state
        .interactor()
        .delta_home_clone_sizes()
        .await
        .into_iter()
        .map(WireStorageDeltaCloneSize::from)
        .collect();
    Ok(Json(WireStorageDeltaCloneSizesResponse { sizes }))
}

/// `DELETE /api/storage/delta-clones` — remove one of the listed clones,
/// checked again right before. A path that is not one of them is a `409`
/// (`not_a_delta_clone`); see
/// `delta_usecase::InteractorCore::remove_delta_home_clone`.
pub(crate) async fn remove_delta_clone(
    State(state): State<AppState>,
    Json(request): Json<WireRemoveDeltaCloneRequest>,
) -> Result<Json<WireRemoveDeltaCloneResponse>, ApiError> {
    let removal = state
        .interactor()
        .remove_delta_home_clone(&request.path)
        .await?;
    Ok(Json(WireRemoveDeltaCloneResponse::from(removal)))
}
