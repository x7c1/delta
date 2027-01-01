//! Re-adopting surviving panes at boot brings back sessions that were open
//! before the restart; it is not an opening, so it dates nothing and the open
//! sessions keep the order they were opened in.

use crate::interactor::testing::*;
use crate::HookEndpointChange;

use super::opening_order_support::{open_ids, opened_at};
use super::readoption_support::{left_behind, survives};

#[tokio::test]
async fn boot_readoption_keeps_the_order_the_sessions_were_opened_in() {
    let ix = interactor();
    let first = left_behind(&ix, "sess-first", "delta-1").await;
    let second = left_behind(&ix, "sess-second", "delta-2").await;
    survives(&ix, "delta-1");
    survives(&ix, "delta-2");
    let first_before = opened_at(&ix, &first).await;
    let second_before = opened_at(&ix, &second).await;

    let summary = ix
        .readopt_surviving_sessions(HookEndpointChange::Unchanged)
        .await
        .unwrap();

    assert_eq!(summary.adopted, 2);
    assert_eq!(
        (opened_at(&ix, &first).await, opened_at(&ix, &second).await),
        (first_before, second_before),
        "boot wrote no opening"
    );
    assert_eq!(
        open_ids(&ix).await,
        vec!["sess-first", "sess-second"],
        "the order is kept"
    );
}
