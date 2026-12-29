//! Tests for resolving `owner/repo` to Delta's clone of it in Delta's home.

use std::path::Path;

use crate::error::Error;
use crate::interactor::testing::*;
use crate::DeltaClone;

/// A test interactor whose Delta home is `home`.
fn interactor_in(home: &Path) -> TestInteractor {
    interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.to_str().unwrap())
}

fn path_of(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[tokio::test]
async fn an_existing_clone_is_found() {
    let home = tempfile::tempdir().unwrap();
    let clone = home.path().join("repos/x7c1/delta");
    std::fs::create_dir_all(clone.join(".git")).unwrap();

    let found = interactor_in(home.path())
        .locate_delta_clone("x7c1", "delta")
        .await
        .unwrap();

    assert_eq!(
        found,
        DeltaClone {
            path: path_of(&clone),
            cloned: true,
        }
    );
}

#[tokio::test]
async fn a_repository_not_cloned_yet_resolves_to_the_path_its_clone_takes() {
    let home = tempfile::tempdir().unwrap();

    let found = interactor_in(home.path())
        .locate_delta_clone("x7c1", "delta")
        .await
        .unwrap();

    assert_eq!(
        found,
        DeltaClone {
            path: path_of(&home.path().join("repos/x7c1/delta")),
            cloned: false,
        }
    );
    assert!(
        !home.path().join("repos").exists(),
        "resolving creates nothing"
    );
}

#[tokio::test]
async fn a_directory_that_is_not_a_git_workspace_is_reported_not_taken_for_a_clone() {
    let home = tempfile::tempdir().unwrap();
    let occupied = home.path().join("repos/x7c1/delta");
    std::fs::create_dir_all(&occupied).unwrap();

    let err = interactor_in(home.path())
        .locate_delta_clone("x7c1", "delta")
        .await
        .unwrap_err();

    assert!(
        matches!(&err, Error::DeltaCloneNotAGitWorkspace(path) if *path == path_of(&occupied)),
        "{err:?}"
    );
}

#[tokio::test]
async fn names_differing_only_in_case_find_the_existing_clone() {
    let home = tempfile::tempdir().unwrap();
    let clone = home.path().join("repos/x7c1/delta");
    std::fs::create_dir_all(clone.join(".git")).unwrap();

    let found = interactor_in(home.path())
        .locate_delta_clone("X7C1", "Delta")
        .await
        .unwrap();

    assert!(found.cloned);
    // Compared through the filesystem, since a case-insensitive one would
    // also answer to the case given.
    assert_eq!(
        std::fs::canonicalize(&found.path).unwrap(),
        std::fs::canonicalize(&clone).unwrap()
    );
}

#[tokio::test]
async fn a_new_repository_of_an_owner_present_in_another_case_goes_under_that_owner() {
    let home = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(home.path().join("repos/x7c1/delta/.git")).unwrap();

    let found = interactor_in(home.path())
        .locate_delta_clone("X7C1", "Coffret")
        .await
        .unwrap();

    assert!(!found.cloned);
    assert_eq!(
        std::fs::canonicalize(Path::new(&found.path).parent().unwrap()).unwrap(),
        std::fs::canonicalize(home.path().join("repos/x7c1")).unwrap()
    );
    assert!(found.path.ends_with("/Coffret"), "{}", found.path);
}

#[tokio::test]
async fn names_that_are_not_github_names_are_refused() {
    let home = tempfile::tempdir().unwrap();
    let ix = interactor_in(home.path());

    for bad in [
        "a/b",
        "..",
        ".",
        ".git",
        "",
        "a b",
        "-x",
        "a\\b",
        "a+b",
        ".delta-clone+x",
        ".delta-clone-tmp-x",
    ] {
        let as_owner = ix.locate_delta_clone(bad, "delta").await.unwrap_err();
        assert!(
            matches!(&as_owner, Error::InvalidRepositoryRef(name) if name == bad),
            "owner {bad:?}: {as_owner:?}"
        );
        let as_repo = ix.locate_delta_clone("x7c1", bad).await.unwrap_err();
        assert!(
            matches!(&as_repo, Error::InvalidRepositoryRef(name) if name == bad),
            "repository {bad:?}: {as_repo:?}"
        );
    }
}

#[tokio::test]
async fn names_github_allows_are_accepted() {
    let home = tempfile::tempdir().unwrap();
    let found = interactor_in(home.path())
        .locate_delta_clone("x7c1-org", "my_repo.rs")
        .await
        .unwrap();
    assert!(
        found.path.ends_with("repos/x7c1-org/my_repo.rs"),
        "{}",
        found.path
    );
}

#[tokio::test]
async fn a_name_beginning_with_a_dot_is_accepted_and_its_clone_found() {
    let home = tempfile::tempdir().unwrap();
    let ix = interactor_in(home.path());

    let before = ix.locate_delta_clone("x7c1", ".github").await.unwrap();
    assert_eq!(
        before,
        DeltaClone {
            path: path_of(&home.path().join("repos/x7c1/.github")),
            cloned: false,
        }
    );

    std::fs::create_dir_all(home.path().join("repos/x7c1/.github/.git")).unwrap();
    let after = ix.locate_delta_clone("x7c1", ".github").await.unwrap();
    assert!(after.cloned, "{after:?}");
}

#[tokio::test]
async fn without_a_home_nothing_is_located() {
    let err = interactor_with_git(FakeGitWorktree::default())
        .locate_delta_clone("x7c1", "delta")
        .await
        .unwrap_err();
    assert!(matches!(err, Error::Internal(_)), "{err:?}");
}
