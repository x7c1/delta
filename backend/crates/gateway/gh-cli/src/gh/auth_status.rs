//! [`Gh`]'s check that `gh` is installed and logged in: `gh auth status`,
//! remembered once it succeeds and asked again until then.

use super::Gh;

impl Gh {
    /// Whether `gh` is authenticated: remembered once it is, asked again
    /// (`gh auth status`) on every call until then.
    pub(super) async fn check_auth(&self) -> bool {
        self.authenticated
            .get_or_try_init(|| async {
                if self.run_auth_status().await {
                    Ok(())
                } else {
                    Err(())
                }
            })
            .await
            .is_ok()
    }

    /// Run `gh auth status` and report whether gh considers itself
    /// authenticated.
    ///
    /// A missing binary (`NotFound`) and any other I/O error both collapse
    /// to `false` so a host without gh installed still answers the
    /// availability question rather than erroring — the use case represents
    /// that as "PR tab disabled" rather than as a 5xx.
    async fn run_auth_status(&self) -> bool {
        match self.gh(&["auth", "status"]).output().await {
            Ok(output) => output.status.success(),
            Err(err) => {
                tracing::debug!(error = %err, "gh auth status failed; treating gh as unavailable");
                false
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use delta_usecase::GhCli;

    use super::Gh;

    /// A stand-in `gh` in its own directory, which counts its runs in a file
    /// beside it and exits with the status written in another (`0`, or `1`
    /// for a `gh` that is not logged in).
    struct FakeGh {
        dir: tempfile::TempDir,
    }

    impl FakeGh {
        fn new() -> Self {
            use std::os::unix::fs::PermissionsExt;
            let dir = tempfile::tempdir().unwrap();
            let script = dir.path().join("gh");
            std::fs::write(
                &script,
                "#!/bin/sh\n\
                 dir=$(dirname \"$0\")\n\
                 echo run >> \"$dir/runs\"\n\
                 exit \"$(cat \"$dir/status\")\"\n",
            )
            .unwrap();
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
            let fake = Self { dir };
            fake.answer(1);
            fake
        }

        /// Make the next runs exit with `status`.
        fn answer(&self, status: u8) {
            std::fs::write(self.dir.path().join("status"), status.to_string()).unwrap();
        }

        fn runs(&self) -> usize {
            std::fs::read_to_string(self.dir.path().join("runs"))
                .map(|runs| runs.lines().count())
                .unwrap_or(0)
        }

        /// A gateway that finds this `gh` first on its `PATH`.
        fn gateway(&self) -> Gh {
            let path = format!("{}:/usr/bin:/bin", self.dir.path().display());
            Gh::new(vec![("PATH".to_owned(), path)])
        }
    }

    #[tokio::test]
    async fn a_failed_check_is_asked_again_and_a_success_is_remembered() {
        let fake = FakeGh::new();
        let gh = fake.gateway();

        // Logged out: each check asks `gh` again.
        assert!(!gh.is_authenticated().await);
        assert!(!gh.is_authenticated().await);
        assert_eq!(fake.runs(), 2);

        // `gh auth login` while Delta runs: the next check sees it.
        fake.answer(0);
        assert!(gh.is_authenticated().await);
        assert_eq!(fake.runs(), 3);

        // Once authenticated, the answer is remembered.
        fake.answer(1);
        assert!(gh.is_authenticated().await);
        assert_eq!(fake.runs(), 3);
    }

    #[tokio::test]
    async fn a_missing_gh_is_not_authenticated_and_is_looked_for_again() {
        let empty = tempfile::tempdir().unwrap();
        let gh = Gh::new(vec![(
            "PATH".to_owned(),
            format!("{}:/usr/bin:/bin", empty.path().display()),
        )]);
        assert!(!gh.is_authenticated().await);

        // `gh` installed later, where the gateway looks for it.
        let fake = FakeGh::new();
        fake.answer(0);
        std::fs::copy(fake.dir.path().join("gh"), empty.path().join("gh")).unwrap();
        std::fs::write(empty.path().join("status"), "0").unwrap();
        assert!(gh.is_authenticated().await);
    }
}
