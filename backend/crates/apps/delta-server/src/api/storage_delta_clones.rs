//! `GET /api/storage/delta-clones` — Delta's clones under its home, with what
//! erasing everything would do to each.

use axum::extract::State;
use axum::Json;

use delta_wire::rest::{WireStorageDeltaClone, WireStorageDeltaClonesResponse};

use super::ApiError;
use crate::state::AppState;

/// `GET /api/storage/delta-clones` — every clone under Delta's home, sorted
/// by path, removed or kept as the erase would settle it. Infallible today
/// (a clone git cannot check is reported kept, as failed); the `Result`
/// keeps the handler's shape with its siblings.
pub(crate) async fn list_delta_clones(
    State(state): State<AppState>,
) -> Result<Json<WireStorageDeltaClonesResponse>, ApiError> {
    let mut clones: Vec<WireStorageDeltaClone> = state
        .interactor()
        .preview_delta_home_clones()
        .await
        .into_iter()
        .map(WireStorageDeltaClone::from)
        .collect();
    clones.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Json(WireStorageDeltaClonesResponse { clones }))
}
