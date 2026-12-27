//! The agent's board command changes a board's groups and what is in them, and
//! `show` prints them.

use super::cli::Served;
use super::*;

/// Every group, lane and node of the board, as `<id>:<container>`, a node in a
/// lane naming the lane.
fn containers(board: &Board) -> String {
    fn name(id: Option<&str>) -> &str {
        id.unwrap_or("-")
    }
    let groups = board.groups.iter().map(|group| {
        let outer = group.group.as_ref().map(|outer| outer.as_str());
        format!("{}:{}", group.id.as_str(), name(outer))
    });
    let lanes = board.lanes.iter().map(|lane| {
        let group = lane.group.as_ref().map(|group| group.as_str());
        format!("{}:{}", lane.id.as_str(), name(group))
    });
    let nodes = board.nodes.iter().map(|node| {
        let lane = node.lane.as_ref().map(|lane| lane.as_str());
        let group = node.group.as_ref().map(|group| group.as_str());
        format!("{}:{}", node.id.as_str(), name(lane.or(group)))
    });
    groups
        .chain(lanes)
        .chain(nodes)
        .collect::<Vec<_>>()
        .join(" ")
}

#[tokio::test(flavor = "multi_thread")]
async fn the_command_changes_a_boards_groups_and_what_is_in_them() {
    let served = Served::start().await;
    board_file_at(served.workdir(), "a.board.json", "b-a", "Network");
    let workdir = served.workdir().to_owned();
    let on_disk = || board_file::read(workdir.join("a.board.json")).unwrap();
    // Runs a command line whose arguments hold no spaces, on the board.
    let run = |line: &'static str| {
        let mut args: Vec<&str> = line.split(' ').collect();
        args.insert(1, "a.board.json");
        let (served, workdir) = (&served, &workdir);
        async move {
            let (code, stdout, stderr) = served.run(workdir, &args, "").await;
            assert_eq!(code, 0, "{line}: {stderr}");
            stdout
        }
    };

    // Each command, what it prints, and where everything is on disk after it.
    for (line, printed, after) in [
        (
            "add-group --label Subnet --id subnet",
            "added group subnet\n",
            "subnet:-",
        ),
        (
            "add-group --label VPC --id vpc",
            "added group vpc\n",
            "subnet:- vpc:-",
        ),
        (
            "set-group subnet --group vpc",
            "changed group subnet\n",
            "subnet:vpc vpc:-",
        ),
        (
            "set-group subnet --no-group",
            "changed group subnet\n",
            "subnet:- vpc:-",
        ),
        (
            "set-group subnet --label Private --group vpc",
            "changed group subnet\n",
            "subnet:vpc vpc:-",
        ),
        (
            "add-group --label Empty --id empty --group subnet",
            "added group empty\n",
            "subnet:vpc vpc:- empty:subnet",
        ),
        (
            "rm-group empty",
            "removed group empty\n",
            "subnet:vpc vpc:-",
        ),
        (
            "add-lane --label Ops --id ops --group subnet",
            "added lane ops\n",
            "subnet:vpc vpc:- ops:subnet",
        ),
        (
            "add-lane --label Dev --id dev",
            "added lane dev\n",
            "subnet:vpc vpc:- ops:subnet dev:-",
        ),
        (
            "set-lane dev --group subnet --before ops",
            "changed lane dev\n",
            "subnet:vpc vpc:- dev:subnet ops:subnet",
        ),
        (
            "add-node --label API --id api --group vpc",
            "added node api\n",
            "subnet:vpc vpc:- dev:subnet ops:subnet api:vpc",
        ),
        (
            "set-node api --lane ops",
            "changed node api\n",
            "subnet:vpc vpc:- dev:subnet ops:subnet api:ops",
        ),
        (
            "add-node --label DB --id db",
            "added node db\n",
            "subnet:vpc vpc:- dev:subnet ops:subnet api:ops db:-",
        ),
        (
            "set-node db --group subnet",
            "changed node db\n",
            "subnet:vpc vpc:- dev:subnet ops:subnet api:ops db:subnet",
        ),
    ] {
        assert_eq!(run(line).await, printed, "{line}");
        assert_eq!(containers(&on_disk()), after, "{line}");
    }

    assert_eq!(
        run("show").await,
        "board b-a  Network\n\
         groups:\n\
         vpc  VPC\n\
         \x20   subnet  Private\n\
         lanes:\n\
         dev  Dev  [group subnet]\n\
         ops  Ops  [group subnet]\n\
         nodes:\n\
         api  API  [lane ops]\n\
         db  DB  [group subnet]\n\
         edges:\n"
    );
    assert_eq!(
        run("show api").await,
        "api  API  [lane ops (Ops)]  [group subnet (Private)]\nedges:\n"
    );
    assert_eq!(
        run("show db").await,
        "db  DB  [group subnet (Private)]\nedges:\n"
    );

    for (line, printed, after) in [
        (
            "set-lane dev --no-group",
            "changed lane dev\n",
            "subnet:vpc vpc:- ops:subnet dev:- api:ops db:subnet",
        ),
        (
            "rm-group subnet",
            "removed group subnet, leaving in group vpc: nodes db; lanes ops\n",
            "vpc:- ops:vpc dev:- api:ops db:vpc",
        ),
        (
            "set-node db --no-group",
            "changed node db\n",
            "vpc:- ops:vpc dev:- api:ops db:-",
        ),
        (
            "rm-group vpc",
            "removed group vpc, leaving in no group: lanes ops\n",
            "ops:- dev:- api:ops db:-",
        ),
    ] {
        assert_eq!(run(line).await, printed, "{line}");
        // Which of two lanes that are not siblings is first means nothing.
        let sorted = |text: &str| {
            let mut words: Vec<String> = text.split(' ').map(Into::into).collect();
            words.sort();
            words
        };
        assert_eq!(sorted(&containers(&on_disk())), sorted(after), "{line}");
    }
}
