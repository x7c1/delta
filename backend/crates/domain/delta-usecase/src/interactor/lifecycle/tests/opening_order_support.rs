//! Shared reads for the tests of the open sessions' order: when a session was
//! last opened, and the order the session list gives the open ones.

use delta_model::SessionId;

use crate::interactor::testing::*;

/// When `id` was last opened, as its row records it.
pub(super) async fn opened_at(ix: &TestInteractor, id: &SessionId) -> String {
    ix.store().session(id).await.unwrap().unwrap().opened_at
}

/// The open sessions' ids in the order the session list gives them.
pub(super) async fn open_ids(ix: &TestInteractor) -> Vec<String> {
    ix.list_sessions_page(None, 50)
        .await
        .unwrap()
        .listings
        .into_iter()
        .filter(|l| l.open)
        .map(|l| l.session.id.as_str().to_owned())
        .collect()
}
