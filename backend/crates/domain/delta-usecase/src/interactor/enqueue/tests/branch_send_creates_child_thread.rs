use delta_model::{MessageUuid, SessionId};

use crate::interactor::testing::*;

#[tokio::test]
async fn branch_send_creates_child_thread() {
    let ix = interactor();
    ix.on_user_prompt_submit(submit("seed")).await.unwrap();
    let main = ix
        .store()
        .main_thread_id(&SessionId::from("sess-1"))
        .await
        .unwrap();

    let parent = MessageUuid::from("uuid-parent");
    let (send, _) = ix
        .enqueue_send(branch_off(main, &parent), "branch text", None)
        .await
        .unwrap();

    assert_ne!(send.thread_id, main, "branch send targets a new thread");
    assert_eq!(send.semantic_parent_uuid, Some(parent.clone()));
    let child = ix.store().thread(send.thread_id).await.unwrap().unwrap();
    assert_eq!(child.parent_thread_id, Some(main));
    assert_eq!(child.root_message_uuid, Some(parent));
}

/// The child thread answers the quote its branch send carried, read back from
/// that send; the send keeps the quote exactly as it was given, and the thread
/// it branched from answers none.
#[tokio::test]
async fn branch_send_child_thread_answers_its_quote() {
    let ix = interactor();
    ix.on_user_prompt_submit(submit("seed")).await.unwrap();
    let main = ix
        .store()
        .main_thread_id(&SessionId::from("sess-1"))
        .await
        .unwrap();

    let quote = "  the selected\npassage  ";
    let (send, _) = ix
        .enqueue_send(
            branch_off(main, &MessageUuid::from("uuid-parent")),
            "branch text",
            Some(quote),
        )
        .await
        .unwrap();

    assert_eq!(send.locator_quote.as_deref(), Some(quote));
    let child = ix.store().thread(send.thread_id).await.unwrap().unwrap();
    assert_eq!(child.locator_quote.as_deref(), Some(quote));
    let trunk = ix.store().thread(main).await.unwrap().unwrap();
    assert_eq!(trunk.locator_quote, None);
}
