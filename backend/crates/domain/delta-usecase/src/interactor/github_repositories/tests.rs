//! Tests for the Repository tab's GitHub use cases. The shared `FakeGhCli`
//! scripts what GitHub answers; a clone in Delta's home is what makes a row's
//! `has_local_clone` true.

use std::sync::Arc;

use crate::error::Error;
use crate::github_repository::GithubRepository;
use crate::github_repository_page::GithubRepositoryPage;
use crate::interactor::testing::*;

fn github_repository(owner: &str, name: &str) -> GithubRepository {
    GithubRepository {
        owner: owner.into(),
        name: name.into(),
        disk_usage_kb: 2048,
        pushed_at: Some("2026-12-01T00:00:00Z".into()),
        default_branch: Some("main".into()),
        has_local_clone: false,
    }
}

/// A Delta home holding a clone of `x7c1/Delta` (cased differently from what
/// GitHub answers, as names are matched whatever their case).
async fn home_with_a_clone() -> (tempfile::TempDir, FakeGitWorktree) {
    let home = tempfile::tempdir().unwrap();
    let owner_dir = home.path().join("repos/x7c1");
    let clone_path = owner_dir.join("Delta");
    std::fs::create_dir_all(clone_path.join(".git")).unwrap();
    let git = FakeGitWorktree::default().with_origin_url(
        clone_path.to_str().unwrap(),
        "git@github.com:x7c1/Delta.git",
    );
    (home, git)
}

fn page() -> GithubRepositoryPage {
    GithubRepositoryPage {
        repositories: vec![
            github_repository("x7c1", "delta"),
            github_repository("x7c1", "other"),
        ],
        has_more: true,
    }
}

#[tokio::test]
async fn the_recent_repositories_mark_those_delta_has_a_clone_of() {
    let (home, git) = home_with_a_clone().await;
    let gh = Arc::new(FakeGhCli::cloning().with_github_page(page()));
    let ix = interactor_with_git_and_gh(git, gh).with_delta_home(home.path().to_str().unwrap());

    let list = ix.list_github_repositories().await.unwrap();

    assert!(list.gh_available);
    assert!(list.page.has_more);
    let marks: Vec<(String, bool)> = list
        .page
        .repositories
        .iter()
        .map(|repository| (repository.slug(), repository.has_local_clone))
        .collect();
    assert_eq!(
        marks,
        [
            ("x7c1/delta".to_owned(), true),
            ("x7c1/other".to_owned(), false)
        ]
    );
}

#[tokio::test]
async fn a_search_marks_its_matches_and_passes_the_text_trimmed() {
    let (home, git) = home_with_a_clone().await;
    let gh = Arc::new(FakeGhCli::cloning().with_github_page(page()));
    let ix = interactor_with_git_and_gh(git, Arc::clone(&gh))
        .with_delta_home(home.path().to_str().unwrap());

    let list = ix.search_github_repositories("  del ").await.unwrap();

    assert!(list.page.repositories[0].has_local_clone);
    assert!(!list.page.repositories[1].has_local_clone);
    assert_eq!(gh.searched(), ["del"]);
}

#[tokio::test]
async fn a_blank_search_finds_nothing_without_asking_github() {
    let gh = Arc::new(FakeGhCli::cloning().with_github_page(page()));
    let ix = interactor_with_git_and_gh(FakeGitWorktree::default(), Arc::clone(&gh));

    let list = ix.search_github_repositories("   ").await.unwrap();

    assert!(list.gh_available);
    assert!(list.page.repositories.is_empty());
    assert!(gh.searched().is_empty());
}

#[tokio::test]
async fn a_lookup_by_url_finds_the_repository_and_marks_its_clone() {
    let (home, git) = home_with_a_clone().await;
    let gh = Arc::new(FakeGhCli::cloning().with_findable(vec![github_repository("x7c1", "delta")]));
    let ix = interactor_with_git_and_gh(git, gh).with_delta_home(home.path().to_str().unwrap());

    let lookup = ix
        .lookup_github_repository("https://github.com/x7c1/delta/pull/3")
        .await
        .unwrap();

    assert!(lookup.gh_available);
    let repository = lookup.repository.expect("found");
    assert_eq!(repository.slug(), "x7c1/delta");
    assert!(repository.has_local_clone);
}

#[tokio::test]
async fn a_repository_github_does_not_show_is_not_found() {
    let gh = Arc::new(FakeGhCli::cloning());
    let ix = interactor_with_git_and_gh(FakeGitWorktree::default(), gh);

    let err = ix
        .lookup_github_repository("x7c1/missing")
        .await
        .unwrap_err();

    assert!(
        matches!(&err, Error::GithubRepositoryNotFound(slug) if slug == "x7c1/missing"),
        "{err:?}"
    );
}

#[tokio::test]
async fn a_lookup_of_something_that_names_no_repository_is_refused() {
    let gh = Arc::new(FakeGhCli::cloning());
    let ix = interactor_with_git_and_gh(FakeGitWorktree::default(), gh);

    let err = ix
        .lookup_github_repository("not a repository")
        .await
        .unwrap_err();

    assert!(matches!(err, Error::InvalidRepositoryRef(_)), "{err:?}");
}

#[tokio::test]
async fn gh_unavailable_answers_empty_with_the_flag_off() {
    let gh = Arc::new(FakeGhCli::unauthenticated().with_github_page(page()));
    let ix = interactor_with_git_and_gh(FakeGitWorktree::default(), Arc::clone(&gh));

    let recent = ix.list_github_repositories().await.unwrap();
    let search = ix.search_github_repositories("delta").await.unwrap();
    let lookup = ix.lookup_github_repository("x7c1/delta").await.unwrap();

    assert!(!recent.gh_available && recent.page.repositories.is_empty());
    assert!(!search.gh_available && search.page.repositories.is_empty());
    assert!(!lookup.gh_available && lookup.repository.is_none());
    assert!(gh.searched().is_empty(), "GitHub is never asked");
}
