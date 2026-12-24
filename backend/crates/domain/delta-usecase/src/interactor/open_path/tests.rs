use std::sync::Arc;

use crate::error::Error;
use crate::interactor::testing::*;
use crate::ports::ExternalOpener;

use super::DEFAULT_APP_COMMAND;

#[tokio::test]
async fn opens_the_path_found_with_the_default_application() {
    let opener = Arc::new(FakeExternalOpener::default());
    let ix = interactor().with_external_opener(Arc::clone(&opener) as Arc<dyn ExternalOpener>);
    ix.workspace
        .openable
        .lock()
        .unwrap()
        .push("/work/src/a.rs".to_owned());

    ix.open_path("src/a.rs:12", Some("/work")).await.unwrap();

    let calls = opener.calls();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].command, DEFAULT_APP_COMMAND);
    assert_eq!(calls[0].args, [FakeWorkspace::canonical("/work/src/a.rs")]);
}

#[tokio::test]
async fn refuses_a_path_that_is_not_openable() {
    let opener = Arc::new(FakeExternalOpener::default());
    let ix = interactor().with_external_opener(Arc::clone(&opener) as Arc<dyn ExternalOpener>);

    assert_eq!(ix.openable_path("/tmp/run.sh", None).await.unwrap(), None);
    let err = ix.open_path("/tmp/run.sh", None).await.unwrap_err();

    assert!(matches!(err, Error::PathNotOpenable(path) if path == "/tmp/run.sh"));
    assert!(opener.calls().is_empty());
}
