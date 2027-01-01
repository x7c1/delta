# Install the desktop app

## Overview

How to download, open and run the Delta desktop app from a GitHub Release,
without building anything. Bundles are published for macOS (Apple silicon
only; Intel Macs are not supported) and for Ubuntu and other Debian-based
distributions (x86_64, as a `.deb`). The app does not bundle `tmux` or the
agent CLIs, and the macOS build is unsigned, so the first launch on a Mac
needs a one-time Gatekeeper workaround.

- **[macOS](macos.md)** — the `.dmg`, and getting past Gatekeeper
- **[Ubuntu](ubuntu.md)** — the `.deb`, and the WebKitGTK notes

Every bundle on a Release is signed by the release workflow; how to check a
download by hand is in [Checking a download](#checking-a-download).

To run Delta from source instead, see
[the development guide](../development/README.md).

## What the app needs on the host

The app contains the Delta server and UI, but not the tools it drives:

- **`tmux`.** Agent sessions run inside tmux. Without it the app shows an
  error dialog at startup and exits.
- **An agent CLI.** An authenticated Claude Code (`claude`) and/or Codex
  (`codex`). Log in once from a terminal; Delta reuses that login and never
  runs the sign-in flow itself.

An app launched from Finder or a desktop file does not inherit a terminal's
environment, so at launch the app asks your login shell for its `PATH` and
uses that to find `tmux`, `claude` and `codex`. If a command works in a new
terminal window, the app finds it too.

## Where the app keeps its data

The app creates its data directory on first launch:

| Platform | Directory |
|---|---|
| macOS | `~/Library/Application Support/io.github.x7c1.delta/` |
| Ubuntu | `~/.local/share/io.github.x7c1.delta/` |

It holds:

- `delta.db`, the database, with its `delta.db-wal` and `delta.db-shm` files
  (SQLite runs in WAL mode). The database shrinks as sessions are deleted
  (`auto_vacuum = FULL`), and `delta.db-wal` is cut back to 4 MiB after each
  checkpoint.
- `delta.db.bak-v<N>`, a snapshot of the database taken before an upgrade step
  that rewrites data (see [Updating](#updating)). Snapshots are kept until you
  delete them from Settings → Storage.
- `delta-hook-state.json`, the hook state file (see below).
- `logs/`, on Ubuntu only, the app's log files (on macOS they are in
  `~/Library/Logs/io.github.x7c1.delta/`; see
  [logging](../development/logging.md#the-desktop-apps-log-file)).
- `sessions/`, only when an older version left it: the working directories
  it gave sessions started without a repository or a chosen folder. Delta no
  longer creates it (every session starts in a folder you choose) and leaves an
  existing one in place; Settings → Storage still lists it, and erasing
  everything deletes it.
- `settings/<port>.json`, the settings a session is launched with. There is one
  file for every port the app has used, and beside each, the
  `settings/<port>-<endpoint>.curl` files the settings' status line and
  `SessionStart` hook read their hook URL from, so the hook secret stays off
  their command lines. Beside them, `settings/<port>-board-plugin/` is the
  plugin that gives every Claude session the board command, rewritten at
  each start, and `settings/<port>-board-credentials/` holds one owner-only
  file per running Claude session with its board credential, removed when the
  session ends.
- `tmux.conf`, the configuration of Delta's tmux server.
- `updates/`, a newer release the desktop app downloaded and verified, with
  its signature (`<file>.minisig`) beside it, kept until it is installed; a download of another version replaces it, and the
  app removes it at startup once it runs that version or a newer one.
  Settings → Storage shows its size.

The directory is readable by you only (mode `0700`): the app creates it that
way before anything else writes there, and at startup restricts one an earlier
version left readable, together with its `logs/`, `updates/` and any
`sessions/` an older version left.
The database, the files SQLite keeps beside it, its snapshots, the log files,
the hook state file and the settings files are readable by you only (mode
`0600`) as well. A directory named with `DELTA_DATA_DIR` keeps the mode it has;
the files in it are restricted all the same.

Conversation transcripts are not in it: they stay where Claude Code and Codex
write them.

The webview that draws the UI keeps its own storage:

- **macOS.** Outside the data directory, in
  `~/Library/WebKit/io.github.x7c1.delta/` and
  `~/Library/Caches/io.github.x7c1.delta/`.
- **Ubuntu.** Inside the data directory, in `localstorage/`, `storage/`,
  `CacheStorage/` and `WebKitCache/`.

The app remembers its window's size in `window-size.json` and whether it was
maximized in `.window-state.json`, both written as it quits: in the data
directory on macOS, and in `~/.config/io.github.x7c1.delta/` on Ubuntu.

tmux keeps the socket of Delta's tmux server, `io.github.x7c1.delta`, in
`/tmp/tmux-<uid>/` on both platforms (under `$TMUX_TMPDIR` instead, if you set
it). The socket file stays there after the server ends.

### The hook state file

Each Claude Code session calls back into Delta through hook URLs that carry
Delta's port and a hook secret, and it keeps calling the URLs it was launched
with until it exits — also after Delta itself has quit and started again. So
that those calls still reach Delta and are accepted, the app keeps both in
`delta-hook-state.json`, in the data directory:

- `hook_secret` — minted on the first launch and reused on every launch after.
- `port` — the port the app took. The next launch tries it first; if another
  program holds it by then, the app takes a fresh port, records that one, and
  logs a warning; sessions which survived the restart still call the old port,
  so the app ends them
  (see [Quitting, relaunching and upgrading](#quitting-relaunching-and-upgrading)
  for what those sessions look like).

The file is readable by you only (mode `0600`). If it is ever found readable by
others, the app restricts it to `0600` on startup and logs a warning; delete
the file as well if you want the old secret gone. Deleting the file rotates the
secret on the next launch (and forgets the port). Sessions still running from
before then keep the old values and can no longer report to Delta, so end them
first (see below).

## Quitting, relaunching and upgrading

Only one copy of the app runs at a time. Launching it while it is already
running brings the open window forward and starts nothing else.

Closing the window quits the app and stops the Delta server; so does Cmd-Q on
macOS and Ctrl-Q on Linux. While the terminal has focus, Ctrl-Q on Linux goes
to the terminal instead (click outside it first to quit). Nothing is asked on
the way out. What happens to the sessions that were open depends on the agent:

- **Claude Code sessions keep running.** They run on Delta's own tmux server
  (socket `io.github.x7c1.delta`), not inside the app process, so they carry on
  while the app is closed — a turn in progress finishes. You can watch or type
  into one meanwhile with `tmux -L io.github.x7c1.delta attach`. On the next
  launch the app finds them again before it shows anything: each is listed as
  open, its terminal attaches to the same pane, and whatever it wrote while the
  app was closed appears in the conversation. A session whose pane ended in the
  meantime is listed as closed, and sending to it resumes it as usual.
- **Codex sessions end.** Their `codex app-server` runs inside the app process
  and stops with it. They are listed as closed on the next launch, and the
  next send resumes the conversation where it left off.

A surviving Claude Code session reports back to Delta through the hook URLs it
was launched with. If the next launch could not take the same port, those calls
go to the old port, where some other program may now be listening, so Delta
does not keep such a session: it ends its Claude Code process and lists it as
closed, with the notice *"Delta moved to a new port; resume to reconnect"*.
Sending to it resumes the conversation with hooks aimed at the new port. If
only the hook secret changed (see the hook state file above), the calls still
reach Delta but are refused. Such a session is re-adopted — its output and
terminal work — but prompt echoes, turn ends and permission dialogs do not
arrive, and the session shows the notice *"Delta lost contact with this
session"*. Use its terminal, or choose Close in the session's menu and send
again: Close ends the old process, and the send resumes the conversation with
current settings, which restores everything.

Upgrading works the same way: install the new version over the old one (see
[Updating](#updating)) while sessions are running, and the new version
re-adopts them on its first launch. A re-adopted session keeps running the
Claude Code it was started with until it is closed and resumed.

To stop everything instead, quit the app and then end its tmux server with
`tmux -L io.github.x7c1.delta kill-server`. That ends every Claude Code
session; their conversations stay in Delta and resume on the next send.

## Collapsing the session list

The button to the left of **New session** collapses the session list to a
narrow rail, which leaves more room for the conversation and the panes beside
it. The same button, now at the top of the rail, keeps the list open again.
Delta remembers the choice.

The rail has one tile per open session, with the first letter of its
repository. A mark at the corner of a tile tells how the session is doing:

- **!** — it is waiting for you, for a permission or for the answer to a
  question
- **a spinner** — it is starting or running
- **a dot** — it finished something you have not read yet

Click a tile to go to its session, or rest the pointer on the tiles to have the
whole list float out beside the rail.

The foot of the rail shows how much of your account's usage limits is spent,
with a line for an even pace, and has the settings button. Rest the pointer on
a meter to see the percentage and when the limit resets. While the list floats
out, both are in the list instead.

While the list is collapsed, the top left of the conversation shows the
repository and the branch of the session you are in, and the sub-thread if you
are in one.

## Branching from selected text

Select text in a message and press **Thread** in the menu that appears over the
selection: the message box then shows *Branch from selected text* with the
quote, and what you send there starts a sub-thread about that passage. The
agent receives the whole quote with your message. A quote taller than three
lines of text, whether it has line breaks or one long line wraps, is folded to
its first three lines; *Show all* unfolds it and *Show less* folds it again,
before the send and in the sub-thread alike. Folding follows the width of the
pane, so a quote that fits after you widen it is no longer folded.

The sub-thread keeps the quote above its first message, scrolling with the
conversation. *Go to the message* there takes you to the message the passage
was selected from, in the thread you branched from.

## Keyboard shortcuts

- **Ctrl-Tab** focuses the next session in the session list, and
  **Ctrl-Shift-Tab** the previous one, in the order the list shows them. At
  the top or bottom of the list the focus stays where it is, and only the
  sessions already loaded into the list count. With no session focused (the
  new-session screen), both keys go to the first. The keys work wherever the
  focus is, terminal and message box included, and are never passed on to
  them. On both macOS and Linux this is Ctrl, not Cmd. Browsers keep Ctrl-Tab
  for their own tabs, so this works in the desktop app only.

## Starting a session from a GitHub repository

The **Repository** tab of the new-session screen lists the repositories Delta
already knows a clone of, and below them, under *On GitHub*, the 30
repositories the account `gh` is logged in as pushed to most recently (its
own, those it collaborates on and its organizations', archived ones left out).
The GitHub list needs the GitHub CLI: without `gh`, or before `gh auth login`,
the tab says so in its place and keeps the repositories Delta knows; the
**Directory** tab is the other way to start. After installing `gh` or logging
in, press **Check again** (or open the tab again): Delta looks for `gh` again
until it finds it, with no restart.

The field at the top narrows both lists as you type, and once you stop typing
searches GitHub too, among the account's and its organizations' repositories
(type `owner/` and part of a name to search one owner's). When more match than
are shown, the tab says so: type more of the name. Paste `owner/repo` or a
GitHub URL to offer that one repository, even one outside your account's; if
GitHub does not show it, the tab says so, and `gh auth status` tells which
account `gh` uses. The scheme and host of a URL may be written in any case. A
repository with no commits yet cannot be picked, nor one whose name begins with
a hyphen: Delta does not start sessions in those. A name beginning with a dot,
such as an organization's `.github`, is picked like any other.

Picking a repository Delta knows a clone of starts in that clone. While the
list of repositories Delta knows is still loading, or could not load, a row
under *On GitHub* that Delta has a clone of cannot be picked and says why, so
that Delta does not clone it a second time.
Picking one it has none of starts the session in a clone Delta makes in its
home: type the first message and send, and the rest happens on its own (see
[a session waiting for its repository](#a-session-waiting-for-its-repository)). If Claude Code does not trust the repository yet, Delta asks
first, naming the repository, as it does before trusting a worktree's
repository; cancelling sends nothing. When the repository is 500 MB or more and Delta has no clone of it, a
line above the message box says it is large and the first setup takes a while.

## Starting a session from a pull request

The new-session screen's **PR** tab lists the open pull requests that ask for
your review and the ones you opened. Pick one and send your first message: the
session works on the pull request's branch, in a worktree of its repository.
When you have a clone of that repository, the worktree comes from it. When you
do not, the session starts in the repository itself, and Delta clones it into
its home first (see
[a session waiting for its repository](#a-session-waiting-for-its-repository)).
For a repository of 500 MB or more, the screen says above the message box that
the first setup takes a while.

A pull request from a fork, marked *fork* in the list, cannot be started: its
branch is in the fork, which Delta does not clone and a session could not push
to. Picking it says so and changes nothing. A pull request whose repository you
have a clone of waits for the list of repositories Delta knows, through which
it finds that clone; if that list could not load, picking the pull request says
so rather than cloning the repository again, and **Retry** picks it once the
list loads. Without `gh`, or before `gh auth login`, the tab says so; press
**Check again** once it is set up.

If Claude Code does not trust the repository yet, Delta asks before sending,
and before cloning anything, naming the repository it asks about; **Cancel**
sends nothing and keeps your message.
Once the repository is cloned, if the pull request's branch changes agent
configuration of its own (`.claude/`, `.mcp.json`, `CLAUDE.md`) compared with
the default branch, the session stops before the agent starts and shows the
changes above the message box: **Start** starts the agent on exactly the
commit shown, and **Don't start** ends the session without starting it,
keeping the messages you sent to it.

## A session waiting for its repository

A session started from a GitHub repository that Delta has no clone of yet
waits while Delta clones it into `~/.delta/repos/<owner>/<repo>`. Meanwhile
its card reads **Starting**, like any session on its way up, and its screen
says *Preparing* and the repository's `owner/repo` above the message box,
with the step git is on (*Receiving objects*, *Resolving deltas*, …) and,
when git gives one, how far through it is. You can write to the session
already: messages wait in the queue and are sent once the agent is up. When
the clone is done the session starts as any other does: Delta cuts its
worktree off the clone and launches the agent. The notice stops showing the
clone's step as soon as the clone is done, and goes once the session reads as
starting its agent.

If the branch it starts on changes agent configuration of its own, the session
waits for you to confirm it (see
[starting a session from a pull request](#starting-a-session-from-a-pull-request)):
its card in the session list shows **confirm**, and its tile in the collapsed
list a **!**, as for a session waiting for a permission or an answer, so you
can find it from anywhere.

If the clone fails — no network, no access to the repository — the session
shows why it never started, with **Remove** and, in the window that started
it, **Retry**, which starts it from the repository again with its first
message and then sends every message you wrote to it while it waited, in
order, so nothing you typed is lost. Closing the session while it waits
cancels it the same way. If Delta quits while it clones, the session is
marked as never started the next time Delta starts; starting a session from
the repository again clones it again.

## Removing sessions

A closed session's **Remove** (in its card's menu) takes it off the list for
good; **Settings → Storage → Remove old sessions** does the same for every
closed session older than the age you pick. Each removal also cleans up the
worktree Delta created for the session, when it has no uncommitted or
untracked changes, with its `~/.claude.json` trust entry, and its
`delta-<session id>` branch once that is merged. The details are in
[the API guide](../api/sessions.md#delete-apisessionsid).

The repository the session worked from stays — even Delta's own clone of it,
under `~/.delta/repos/<owner>/<repo>`, when no other session uses it.
Something outside Delta may refer to that clone: a symlink into it from your
home directory, a path in a configuration file, a script or a scheduled job.
Delta cannot find every such reference, so it never removes a clone on its
own.

### Removing Delta's clones

**Settings → Storage → Clones of repositories** lists every clone under
`~/.delta/repos/`, with its path and its size, and removes one at a time. A
clone cannot be removed, and the list says why, while a listed session uses
it (closed ones included, since a closed session can be resumed, and one still
waiting for that repository's clone), a worktree is still made from it, or it
has uncommitted changes, unpushed commits or a stash. A branch of a pull
request that was squash-merged, whose remote branch was deleted, still counts
as unpushed commits. Removing one asks first: anything that refers to its
path — symlinks, settings, scripts — will break, and files git ignores in it
are deleted with it. Picking the same repository again for a new session
clones it again. A clone you made yourself — under a clone root you
registered, or anywhere else — is never listed. The details are in
[the API guide](../api/settings.md#delete-apistoragedelta-clones).

## Removing everything

Start in the app: **Settings → Storage → Erase everything** removes what Delta
created on this machine and holds none of your work, then stops:

- every session, and Delta's tmux server with its socket file;
- the clean worktrees under `~/.delta/worktrees/`, their `~/.claude.json`
  trust entries, and the merged `delta-<session id>` branches;
- Delta's own clones under `~/.delta/repos/` that hold no work, as
  [removing a clone](#removing-deltas-clones) judges it once every session is
  gone, with their trust entries (then `~/.delta/worktrees/`,
  `~/.delta/repos/` and `~/.delta` themselves, once they are empty);
- Delta's files in the [data directory](#where-the-app-keeps-its-data), the
  [hook state file](#the-hook-state-file) included, then the directory itself
  once nothing else is left in it.

It never deletes work: a worktree with uncommitted or untracked changes, an
unmerged branch, a branch Delta did not create, and a clone of Delta's that
holds work are kept. Before you confirm,
the Erase block lists the worktrees that will stay and the branches of those
worktrees that will stay, each with the reason, and Delta's own clones under
`~/.delta/repos/`: the ones it will remove (a clone whose only worktrees are
clean ones it removes first is among them, unless it holds work of its own),
the ones that will stay because they hold work, with the reason, and the ones
that will stay because a worktree that stays is still made from them, with a
warning that anything referring to a removed clone's path will break;
afterwards a browser is left showing what was kept, with the reason.
The desktop app closes its window, lists what was kept in a message dialog,
and quits when you dismiss it. As it quits it removes its own files too — the
[webview storage](#where-the-app-keeps-its-data) and every other directory it
keeps under its identifier, such as `~/.config/io.github.x7c1.delta` and
`~/.cache/io.github.x7c1.delta` on Ubuntu — so nothing is left under
`io.github.x7c1.delta`. The details are in
[the API guide](../api/settings.md#post-apistorageerase).

What it does not remove is left to you:

1. Remove the app: delete `/Applications/Delta.app` on macOS, or run
   `sudo apt remove delta-desktop` on Ubuntu.
2. Decide about what was kept. A kept worktree holds work: commit or copy what
   you want, then remove it from **Settings → Storage → Worktrees**, which asks
   you to confirm by typing, or with `git worktree remove`. Then
   `git branch --list 'delta-*'` in its repository lists Delta's branches, and
   `git branch -D <branch>` deletes one you no longer want. A session started
   from an existing branch, such as a pull request's, used that branch, which
   Delta never deletes; if the repository had no local branch of that name,
   Delta created one, and it does not start with `delta-`. A kept worktree's
   trust entry stays under `projects` in `~/.claude.json`, keyed by its path;
   the file belongs to Claude Code and holds your other settings too, so remove
   only the keys you no longer want.
3. Claude Code's and Codex's own files — the conversations under `~/.claude`
   and `~/.codex` — belong to those tools, not to Delta, and stay. So does the
   trust you gave a repository in Delta's launch confirmation: its
   `hasTrustDialogAccepted` key under `projects` in `~/.claude.json` is the one
   Claude Code's own dialog writes, and stays as if you had accepted that
   dialog.

If the app does not start any more, take the same steps by hand: end the tmux
server and delete its socket, then the data directory, the
[webview storage](#where-the-app-keeps-its-data), on Ubuntu also
`~/.config/io.github.x7c1.delta` and `~/.cache/io.github.x7c1.delta`, the
worktrees under `~/.delta/worktrees/` (running `git worktree prune` in each
repository afterwards), and their trust entries:

```sh
tmux -L io.github.x7c1.delta kill-server
rm -f "${TMUX_TMPDIR:-/tmp}/tmux-$(id -u)/io.github.x7c1.delta"
```

If you ever ran a version from before the settings and the tmux configuration
moved into the data directory, delete what it left in the system temp
directory — `/tmp` on Ubuntu, `$TMPDIR` on macOS (a per-user directory under
`/var/folders/`; run `echo $TMPDIR` to see yours). On macOS:

```sh
rm -rf "$TMPDIR"/delta-[0-9]* "$TMPDIR"/delta-tmux-io.github.x7c1.delta.conf
```

On Ubuntu:

```sh
rm -rf /tmp/delta-[0-9]* /tmp/delta-tmux-io.github.x7c1.delta.conf
```

If you ran a version before v0.5.0, it used older names that the current app
never touches, and these may also exist: `~/Library/WebKit/delta-app/` and
`~/Library/Caches/delta-app/` on macOS, `delta-tmux-delta.conf` in the temp
directory, and the tmux socket `delta` in `/tmp/tmux-<uid>/`.
End that version's tmux server with `tmux -L delta kill-server` before
deleting them.

## Checking a download

Every bundle on a Release has its signature beside it, `<bundle>.minisig`,
made by the release workflow with a key no build step can read. The in-app
update checks it before installing anything; to check a bundle you downloaded
yourself, download its `.minisig` from the same Release and run
[minisign](https://jedisct1.github.io/minisign/) (`brew install minisign`,
`sudo apt install minisign`) with Delta's public key:

```bash
minisign -Vm Delta_<version>_aarch64.dmg -P RWSvjaqxlJm4wr9SiKBHDAlbhBASzeSf0dbg9loPJdgbTFQOEOX5J1Pl
```

(with `delta-desktop_<version>_amd64.deb` on Ubuntu). It reads the signature
from the `.minisig` next to the file. A good bundle prints `Signature and
comment signature verified` and the trusted comment
`file:<the file's name> version:<version>`; check that both name the file and
version you meant to install. Anything else means the file is not the one the
release workflow published: do not install it.

The Release also records where each bundle was built: a GitHub artifact
attestation linking it to the workflow run and commit that produced it. With
the [GitHub CLI](https://cli.github.com/):

```bash
gh attestation verify Delta_<version>_aarch64.dmg -R x7c1/delta
```

What the signature does and does not protect against is in the
[security guide](../security.md#signed-release-bundles).

Releases published before signing began carry no `.minisig` and no
attestation.

## Updating

When a newer release is out, the footer of the app shows it next to the
version. The app can download, install and restart into it itself, on
Ubuntu ([how](ubuntu.md#updating)) and on macOS ([how](macos.md#updating)),
keeping the download in the data directory's `updates/` (see
[Where the app keeps its data](#where-the-app-keeps-its-data)). Either way you can
also download the bundle from the new Release and install it over the old one
yourself. Your data directory is left as is.

On the first launch of the new version, the database is migrated forward
automatically, with a snapshot taken first when a step is destructive. Going
back is not supported: a database written by a newer version makes an older
one refuse to start. See
[the compatibility policy](../compatibility.md#operational-safety-net-the-startup-gate).
