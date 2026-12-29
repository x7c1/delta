//! Running one GraphQL document through `gh api graphql`, behind a seam so the
//! repository queries can be tested with canned `gh` output.

use async_trait::async_trait;
use tokio::process::Command;

/// What one `gh api graphql` run left behind.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GraphqlOutput {
    /// Whether `gh` exited zero. `gh` exits non-zero when the response carries
    /// GraphQL errors, yet still prints the response body on stdout.
    pub(crate) success: bool,
    /// The exit status, for an error message.
    pub(crate) status: String,
    /// The response body.
    pub(crate) stdout: Vec<u8>,
    /// What `gh` said on stderr, trimmed.
    pub(crate) stderr: String,
}

/// Runs a GraphQL document with string variables. The real one is
/// [`GhGraphql`]; the tests feed canned output instead.
#[async_trait]
pub(crate) trait GraphqlRunner: Send + Sync {
    async fn run(
        &self,
        document: &str,
        variables: &[(&str, &str)],
    ) -> std::io::Result<GraphqlOutput>;
}

/// [`GraphqlRunner`] spawning `gh api graphql`, with the gateway's environment
/// set on it.
#[derive(Debug)]
pub(crate) struct GhGraphql {
    /// Environment variables set on `gh`, on top of the inherited environment
    /// (see `Gh::env`).
    env: Vec<(String, String)>,
}

impl GhGraphql {
    pub(crate) fn new(env: Vec<(String, String)>) -> Self {
        Self { env }
    }

    /// The `gh api graphql` command for `document` and `variables`.
    ///
    /// Every variable goes as `-f name=value`, a raw string that `gh` never
    /// reads as a file reference (`-F` would treat a leading `@` so), and the
    /// document itself as `-f query=…`. No variable may be called `query`, which
    /// `gh` would refuse as an override of the document.
    fn command(&self, document: &str, variables: &[(&str, &str)]) -> Command {
        let mut command = Command::new("gh");
        command
            .args(["api", "graphql"])
            .envs(self.env.iter().map(|(name, value)| (name, value)));
        for (name, value) in variables {
            command.arg("-f").arg(format!("{name}={value}"));
        }
        command.arg("-f").arg(format!("query={document}"));
        command
    }
}

#[async_trait]
impl GraphqlRunner for GhGraphql {
    async fn run(
        &self,
        document: &str,
        variables: &[(&str, &str)],
    ) -> std::io::Result<GraphqlOutput> {
        let output = self.command(document, variables).output().await?;
        Ok(GraphqlOutput {
            success: output.status.success(),
            status: output.status.to_string(),
            stdout: output.stdout,
            stderr: String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_command_carries_the_environment_the_variables_and_the_document() {
        let runner = GhGraphql::new(vec![("PATH".to_owned(), "/opt/bin".to_owned())]);

        let command = runner.command("query { viewer { login } }", &[("q", "@delta in:name")]);

        let envs: Vec<_> = command.as_std().get_envs().collect();
        assert_eq!(envs, [("PATH".as_ref(), Some("/opt/bin".as_ref()))]);
        let args: Vec<_> = command.as_std().get_args().collect();
        assert_eq!(
            args,
            [
                "api",
                "graphql",
                "-f",
                "q=@delta in:name",
                "-f",
                "query=query { viewer { login } }"
            ]
        );
    }
}
