//! The batches the board skill shows the agent, sent to a server.

use super::cli::Served;
use super::*;

/// The edge id written in the skill's second batch on the orders board. It
/// stands for the id the server mints for the edge of the first batch.
const SHOWN_EDGE: &str = "e-7a8b";

#[tokio::test(flavor = "multi_thread")]
async fn a_server_accepts_every_batch_the_skill_shows() {
    let served = Served::start().await;
    std::fs::create_dir(served.workdir().join("docs")).unwrap();
    // `delta-board apply <board> <<'EOF'`, then the batch up to `EOF`.
    let shown: Vec<(&str, &str)> = board_client::SKILL
        .split("\ndelta-board apply ")
        .skip(1)
        .map(|rest| {
            let (board, rest) = rest.split_once(" <<'EOF'\n").unwrap();
            (board, rest.split_once("\nEOF\n").unwrap().0)
        })
        .collect();
    assert_eq!(
        shown.len(),
        board_client::SKILL.matches("<<'EOF'").count(),
        "every batch is read"
    );
    let mut minted = String::new();
    for (index, (path, batch)) in shown.into_iter().enumerate() {
        if !served.workdir().join(path).exists() {
            board_file_at(served.workdir(), path, &format!("b-{index}"), "Shown");
        }
        let batch = batch.replace(SHOWN_EDGE, &minted);
        let (code, applied, stderr) = served.run(served.workdir(), &["apply", path], &batch).await;
        assert_eq!(code, 0, "{path}: {stderr}\n{batch}");
        if let Some(edge) = applied
            .lines()
            .find_map(|line| line.strip_prefix("added edge "))
        {
            edge.clone_into(&mut minted);
        }
    }
}
