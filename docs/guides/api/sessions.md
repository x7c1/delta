# Sessions, threads and messages (`/api/*`)

## Overview

The REST routes that list and drive sessions, and that read a session's thread
tree and a thread's messages. Sends into a session are in
[sends.md](sends.md); shared JSON shapes are in [shapes.md](shapes.md);
conventions and error semantics are in [README.md](README.md).

Sessions are addressed by id. Open/closed is process-runtime state held by the
server: a session that exists in the store but has no live pane is *closed* and
must be reopened before it can receive a send. A restart rebuilds it from what
is still running: a Claude session's row remembers the tmux pane it is bound to,
and before serving, the server re-adopts every remembered pane that still exists
— the session is open again on the same pane, with no `claude` launched, and its
transcript is caught up from where the previous process stopped reading. A
remembered pane that is gone is forgotten and its session stays closed. Codex
sessions end with the server process and are closed after a restart.

A session can also become closed **without being asked to**: when an
adapter-backed provider's process ends unexpectedly (a killed `codex app-server`)
the session settles — its in-flight turn ends as `turn_interrupted`, its pending
permission requests are settled (see
[sends.md](sends.md#the-pending-permission-queue)) — and it reports `open: false`,
announced as `session_closed`. A pane-backed (Claude) session also closes itself
when a background sweep finds its tmux pane gone — its agent exited, crashed or
was killed — and that close settles its pending permission requests the same
way, though no `turn_interrupted` accompanies it
([below](#closed-on-its-own-when-the-pane-is-gone)). Delta does not respawn the
process: a send to such a session resumes it, exactly as after a server restart.

## Sessions

### `GET /api/sessions`

List known sessions, **open-first**, each annotated with its live state and
trunk thread. Every live session comes before every closed one.

- Live sessions are in the order they were opened, oldest first
  (`opened_at`, then `id`, both ascending). `opened_at` is when the session
  was last opened: it is written when the session is created and again when a
  closed session is resumed, and a new message never changes it. So the live
  rows keep their places while the conversations in them advance, and a
  session just started or resumed is listed below every other live one,
  rather than among them where it would shift the rows below it. Re-adopting
  an agent that kept running across a restart of Delta is not an opening, so
  the order survives a restart.
- Closed sessions are most recent activity first. The recency key is a
  session's last activity (`last_activity_at`), falling back to its own
  `created_at` when it has no messages yet.

A closed session never outranks a live one, however recently its transcript was
touched. The server decides the order. This is the browser's hydration
surface: it shows every conversation — open or closed — so the navigator can
route into any of them.

The leading group is wider than `open: true`: a session whose spawn is still in
flight (`status: "spawning"`, not yet bound to a pane) is live too, so a
just-started session is listed at the bottom of the live group from the moment
its first send is accepted, and stays there once it binds.

Query parameters:

- `cursor` (optional) — the previous page's `next_cursor`, passed back
  unchanged. Opaque; a token the server cannot decode is a `400`.
- `limit` (optional) — how many **closed** sessions a page carries, clamped to
  `[1, 100]`. Defaults to `30`. It does not bound the whole page: the first page
  also carries the entire live group, which is small (bounded by the number of
  live panes). Later pages are closed sessions only.

Response:

- **200**:

  ```json
  {
    "sessions": [
      {
        "session": { /* Session */ },
        "open": true,
        "pane_starting": false,
        "hooks_unreachable": false,
        "agent_settings_confirmation": null,
        "main_thread_id": 1,
        "threads": [ /* Thread, ... */ ],
        "last_activity_at": "2026-01-01T00:01:01Z",
        "turn": { "state": "in_flight", "send_id": 7, "thread_id": 2 },
        "running_subagents": [ /* RunningSubagent, ... */ ]
      }
    ],
    "next_cursor": null
  }
  ```

  `open` is `true` when the session currently has a live pane (resumable without
  `--resume`). `pane_starting` is `true` while a still-`spawning` row holds a
  pane the `/pty` bridge may attach to that nothing has bound yet — the window in
  which the launch may be waiting on an interactive prompt only a human can
  answer (see [`spawn_pane_ready`](live-channels.md#session-lifecycle)). It is
  never `true` together with `open`: binding the pane is what ends that window.
  `hooks_unreachable` is `true` for an open session re-adopted after a restart
  whose hook endpoint (port or secret) changed: its agent still calls the old
  hook URLs, so its transcript and terminal work but no hook arrives — no
  prompt echo, turn end or permission dialog. Sends into it are refused
  (`409 session_hooks_unreachable`, see [sends.md](sends.md#post-apisends)).
  Closing the session and sending again resumes it with current settings,
  which clears the flag. It is `false`
  for every session that is not open.
  `agent_settings_confirmation` is what a still-`spawning` session started
  from a repository waits for the user to confirm before its agent starts —
  the `{ branch, commit, agent_config_changes }` the
  [`agent_settings_confirmation_required`](live-channels.md#session-lifecycle)
  frame carried (see
  [sends.md](sends.md#starting-in-a-repository)) — and `null` for every
  session not waiting for one.
  `threads` is every thread of the session — the `main` trunk and its
  branches — in the shape and order
  [`GET /api/sessions/{id}/threads`](#get-apisessionsidthreads) returns them
  (ascending id), so a client can draw each listed session's thread tree from
  the list alone. The server reads the threads of the whole page in one query.
  `last_activity_at` is the ISO-8601 UTC timestamp of the session's
  most recent message (`MAX(message.created_at)`), or `null` when the session has
  no messages yet. `turn` and `running_subagents` are the session's current
  turn and running subagents, in the shapes and with the values
  [`GET /api/sessions/{id}/sends`](sends.md#get-apisessionsidsends) reports
  them (the same live state, so `turn.thread_id` names the thread the turn
  events name). They let a client that starts from nothing — a reload, or a
  reconnect that dropped its event-built running indicators — restore every
  running session's indicator from the list, not only the open session's. A
  session that is not live reports the idle turn and no subagents. `next_cursor` is an opaque token to fetch the following page,
  or `null` on the last page — it advances through the closed sessions, since
  the live group rides on the first page alone.

  Liveness is snapshotted per request, so a session whose state flips partway
  through a page walk can be listed twice or not at all. One that **closes**
  between two fetches appears a second time in the closed portion of a later
  page: it led the first page as live and is no longer excluded from the closed
  stream. One that **opens** between two fetches is missed: it is now excluded
  from the closed stream, while the live group that would carry it rode on the
  first page. Clients need to handle neither — `session_opened` and
  `session_closed`, which are exactly the events that cause them, each
  invalidate the whole list, so the walk restarts from a fresh page 1 at once.

  A session is listed from the moment its first send is accepted, whatever its
  provider: the `POST /api/sends` that spawns it writes the row before the
  launch, and that row carries `status: "spawning"` until the launch binds it —
  the first hook for a Claude session, the adapter's `thread/start` for a Codex
  one. The same row then reads `status: "active"` (announced as
  `session_registered` either way). A spawning session is addressable like any
  other (its threads and open sends are queryable, so the browser can focus it
  and show its first prompt right away), but it is not open — nothing is bound
  to it yet, so it reports `open: false` and nothing can be *dispatched* into
  it. It counts as live for ordering all the same, so it is listed in the live
  group, below the sessions opened before it. A plain
  send to it is still accepted, as a `queued` row typed once the launch binds;
  only a branch send is refused, with `409 session_spawning` (see
  [sends.md](sends.md)). A launch that fails, and a Claude spawn that came up
  but never bound (reaped at its bind deadline), both have their row marked
  `failed` — kept, and still listed, now among the closed sessions rather than
  in the live group — and the client hears `spawn_failed`.

- **400** — a malformed `cursor`.

### `POST /api/sessions/{id}/open`

Resume a closed, known session. For a pane-backed (Claude) session this
re-launches `claude --resume <id>` and binds the new pane — unless the row
remembers a pane that is still running (it survived a restart and was not
re-adopted at boot), which is adopted instead so the conversation is never
driven by two `claude` processes. For a terminal-less (Codex) session it
reconnects the adapter to the provider's thread — there is no pane. Either way
it broadcasts `session_opened`. Re-opening an already-open session is a no-op.

When a Claude session's working directory no longer exists — typically a git
worktree removed while the session was closed — the resume rebuilds it before
launching: it checks the session's `branch_at_launch` out in a new worktree of
its `repo_root`, **at the original path**, since `claude --resume` finds the
transcript and the folder's trust by that absolute path. Missing parent
directories are created, and a stale registration of the vanished worktree is
pruned first. A local branch is checked out as it is, without fetching, so
commits never pushed are restored and `origin` need not have the branch or be
reachable; when only `origin/<branch>` is left, the branch is fetched and a
local branch tracking it is created. A directory
that still exists is resumed in as it is, without touching git. A directory
that is `repo_root` itself or lies below it belongs to the checkout the
session was launched in (the repository's main checkout, or, for a plain spawn
in a linked worktree, that worktree), not to a worktree cut from it, so it is
never rebuilt: a worktree there would nest inside the user's working tree.

- **204 No Content** — the session is now open.
- **404** — no session with that id.
- **409** — the session's transcript is gone and was not found in
  another project directory, so it cannot be resumed (body
  `code: "resume_unavailable"`); it is left closed and no pane is spawned.
- **409** — the session's working directory is gone and cannot be rebuilt,
  because the session does not identify a branch to check out there (it
  recorded no `repo_root` or no `branch_at_launch`, the `branch_at_launch` is
  not a valid branch name, the `repo_root` no longer exists or is not a git
  repository, or the branch exists neither locally nor on `origin`), or
  because the directory lies inside the `repo_root` checkout (body
  `code: "worktree_unrecoverable"`). The message names the
  directory and the reason. Nothing is created and the session stays closed.
- **500** — for a Claude session, asking tmux whether the remembered pane is
  still running, rebuilding a vanished worktree (git refused the checkout —
  for example, the branch is checked out in another worktree that still
  exists — or the fetch of a branch left only on `origin` failed; the message
  carries git's error and the directory stays absent),
  rewriting the session settings file, seeding git trust, or starting the tmux
  session failed; for a Codex session, the adapter's thread-resume call failed.

### `POST /api/sessions/{id}/close`

Close a session. This has two outcomes, decided by whether the session ever
bound an agent.

**A session that has bound is torn down and kept**: the live pane is killed and
dropped from the registry (a terminal-less Codex session is closed through its
adapter instead); the conversation remains in the store and can be reopened.
Closing a session that is already closed is a no-op.

Closing also settles what the session would otherwise strand. Every permission
request still awaiting an answer is **denied** — the agent that asked is gone, so
nobody can answer it — with the reason "the session was closed before this
request could be answered" recorded on the row, and a `permission_resolved`
broadcast for each so a live viewer's dialog clears and the refetch this close
triggers has nothing left to re-raise. A pending `AskUserQuestion` settles the
same way, over the same event. Closing also sweeps any lingering background
subagent whose completion notification can no longer arrive, broadcasting a
`subagent_finished` for each so live viewers' running indicators clear
immediately. All of that goes out before `session_closed`.

**A session that is still starting has its launch cancelled and its row marked
`failed`.** Such a session holds no conversation: its row was written eagerly
when the send was accepted (it is listed as `spawning`) and no transcript line
has been ingested against it, so there is nothing to tear down and keep alive.
Delta therefore reclaims whatever the launch has stood up so far — the launch
preparation is abandoned, an unbound pane is killed, a connected provider is
dropped — and marks the row. The cancellation is reported on the live channel
as a [`spawn_failed`](live-channels.md#session-lifecycle) marked `cancelled`
(the key that tells a requested cancel from a broken launch), whose `reason`
names the close; the same text is stored on the row, and every send the launch
never delivered stays open against it. The session keeps its place in
`GET /api/sessions`, now reading `failed`, and `DELETE /api/sessions/{id}` is
what takes it off the list. This is what makes a wedged launch recoverable: a
`git fetch` hanging past every deadline, or a `spawning` row stranded by a
server restart mid-launch — open/closed is runtime state rebuilt empty on
restart, so no watchdog is left to reap it — would otherwise leave a session
the user could not be rid of.

A `preparing` session — one waiting for Delta to clone the repository it was
started from (see [sends.md](sends.md#starting-in-a-repository)) — is cancelled
the same way, with nothing yet to reclaim: it stops waiting (which stops the
clone and removes its hidden directory when no other session waits for the same
repository) and its row is marked `failed`, with the `spawn_failed` marked
`cancelled` and no `pane_token`.

Either way `session_closed` is broadcast.

- **204 No Content** — the session is closed or its launch was cancelled (or it
  was already closed).
- **404** — no session with that id.
- **500** — killing the tmux session failed.

### Closed on its own when the pane is gone

Delta also closes a session **on its own** when it notices the session's pane is
gone. `open` means Delta holds a binding to a tmux session, and an agent that
goes away without saying so — killed, crashed, its tmux session removed from
outside — leaves that binding pointing at nothing. A background sweep probes each
open session's pane on the same ~500ms tick as the launch watchdog, so a session
whose agent is gone normally reads as open for under a second; a pane that no
longer exists gets the same teardown pressing Close gives (one last transcript
sync, the binding dropped, the pending permission requests settled, the turn
ended, lingering background subagents swept) minus killing a pane that is already
gone, and the same `session_closed` after them.

This is also what ends a session whose agent simply *exited*: quitting `claude`
in the embedded terminal ends its tmux session, and Delta's `SessionEnd` hook
deliberately leaves the binding alone (it fires while the process is still on its
way out), so the sweep is what turns the card closed a tick later.

Only a definite "no such session" closes. A probe Delta could not run at all —
the `tmux` command itself failing — leaves the session open and is retried on the
next tick; a tmux server that is *not running* is not that case, since it answers
"no such session" for every pane and those panes are genuinely gone with it. No
session is ever closed for being merely old.

The session is then closed-and-known like any other, so the next send resumes
it.

### `DELETE /api/sessions/{id}`

Remove a **closed** session from Delta. The `session` row is deleted and the
cascade takes everything hanging off it: threads, messages, sends, permission
requests, subagent records and the transcript sync cursor. There is no request
body.

**A session owns the worktree and the branch Delta created for it, and Delta
never destroys the user's work.** After the rows are deleted, a session that ran
in a git worktree Delta created — its `cwd` lies under the worktree base and it
was cut from a repository (`repo_root`) — has that worktree and branch removed
when they hold no work:

- The worktree is removed with `git worktree remove` **without** `--force`, so
  git itself refuses one with modified or untracked files, and Delta keeps it.
  Files the repository ignores (build output, a `.env` listed in
  `.gitignore`) do not count: git deletes them with a clean worktree. A
  worktree another listed session still works in is kept too.
- After a removal, `git worktree prune` runs in the repository, and the
  `projects` entry Delta seeded for the worktree path in `~/.claude.json` is
  removed.
- The branch is deleted only when it is the `delta-<session id>` branch Delta
  cut for the session, and only with `git branch -d` (never `-D`), which git
  refuses for a branch not merged into its upstream (or `HEAD`); Delta then
  keeps it. A branch still checked out in a kept worktree is kept with it. A
  session started on an existing branch — a pull request's, for example —
  never has that branch deleted.

**Delta's own clones go when nothing uses them and they hold no work.** After
the worktree and branch, the clone in Delta's home the session worked from —
its `repo_root` (or its `cwd` itself) resolves to `<home>/repos/<owner>/<repo>`,
compared after resolving symlinks, so a home reached through a symlink still
counts — is removed when no listed session (closed ones included, since a
closed session can be resumed) has it as its `repo_root` or `cwd`, no
`preparing` session waits for Delta's clone of its repository (whether that
clone is still running, or has finished and the session's launch has not yet
recorded it), and git finds no work in it. It is kept, with the reason, when:

| `reason` | Check, in the clone |
|---|---|
| `in_use_by_another_session` | another listed session uses it, or a `preparing` session waits for that repository's clone (its `owner/repo` compared ignoring case) |
| `worktree_left` | `git worktree list` names a worktree besides the clone itself (after `git worktree prune`) |
| `dirty` | `git status --porcelain` (untracked files included) is not empty |
| `unpushed_commits` | `git rev-list --branches --not --remotes` is not empty |
| `stash` | `git stash list` is not empty |
| `failed` | any other git failure (logged at `warn`) |

A pull request that was squash-merged, with its remote branch deleted, leaves a
local branch that reads as commits on no remote, so such a clone is kept. A
clone that holds no work is removed recursively, then its `projects` entry in
`~/.claude.json` is removed (a failure there is reported as a kept
`trust_entry` and does not undo the removal), and an `<home>/repos/<owner>`
directory left empty is removed too. A clone the user made — under a
registered clone root, or anywhere else — is never touched, and git is not
asked anything about it. Picking the same repository again later clones it
again.

A git failure other than git's refusal (the repository is gone, `git` is
missing) keeps the item as well. Whatever is kept never refuses the removal:
the rows are deleted regardless, and the server logs, at `info`, what was
removed and what was kept and why. A session that ran in the user's own
directory (or in the per-spawn directory an older version gave a session
started without one) has nothing of this kind, and git is not asked anything.
The agent's own transcript and state files (Claude Code's JSONL, Codex's
thread) are never touched. A session removed here cannot be
resumed, because the row `POST /api/sessions/{id}/open` resumes by id is gone.

Removal also stops nothing that is still running, and a session reads as closed
whenever Delta holds no pane for it — including a `claude` started *outside*
Delta, which Delta knows only through its hooks and never holds a pane for, so it
is listed as closed while it runs. Removing one of those does not end it: its
next hook registers the same id again from scratch, so the card comes back, and
— the sync cursor having gone with the row — the JSONL on disk is re-ingested
from its first line. Remove such a session once its agent has exited. The same
goes for a session Delta started in a worktree and that was later resumed
outside Delta: removing it while that agent runs can take a clean worktree out
from under it.

Removal is allowed only for a session that is neither open nor still starting;
state is checked before anything is deleted, so a refusal leaves every row
untouched. Both refusals are conflicts with current state, and they carry
different codes because they ask the caller for different things: close it
first, versus wait for it to come up. Open/closed is process-runtime state (see
the overview above), not the row's `status`.

A `preparing` session — one waiting for Delta to clone the repository it was
started from (see [sends.md](sends.md#starting-in-a-repository)) — is neither:
nothing of it is launched yet, so it is removed like a closed session. It stops
waiting first, which stops the clone and removes its hidden directory when no
other session waits for the same repository.

`session_removed` is broadcast on success — its own event, not `session_closed`:
a client hearing it must drop the session rather than re-render it as closed.

- **200** — the session and its rows are gone, whatever was kept on disk. The
  body says what removing it did on disk:

  ```json
  {
    "removed": [
      { "kind": "worktree", "target": "/home/u/.delta/worktrees/x7c1-delta-0198c0de-…" },
      { "kind": "trust_entry", "target": "/home/u/.delta/worktrees/x7c1-delta-0198c0de-…" },
      { "kind": "branch", "target": "delta-0198c0de-…" }
    ],
    "kept": [
      {
        "session_id": "0198c0de-…",
        "kind": "clone",
        "target": "/home/u/.delta/repos/x7c1/delta",
        "reason": "unpushed_commits",
        "detail": null
      }
    ]
  }
  ```

  `removed` is in removal order, each item a `kind` and its `target`; `kept`
  items are shaped as [`POST /api/sessions/prune`](#post-apisessionsprune)'s.
  Both are empty for a session that ran in the user's own directory and worked
  from no clone of Delta's.
- **404** — no session with that id (including a second removal of the same
  session).
- **409** — the session is open (body `code: "session_open"`), whether idle or
  mid-turn; a turn in flight is not interrupted. Or the session is still
  starting (body `code: "session_spawning"`) — its launch is still being
  prepared, its pane is up awaiting its first hook, or its row still says
  `spawning`.
- **500** — the delete failed in the store.

### `POST /api/sessions/prune`

Remove old closed sessions in bulk, for the Settings dialog's Storage
category. Each matching session is removed exactly as
[`DELETE /api/sessions/{id}`](#delete-apisessionsid) removes one, so its rule on
the worktree and branch Delta created, and on Delta's own clones, applies
unchanged: a worktree with uncommitted or untracked files, an unmerged branch,
a clone holding work, and the rest of what that section keeps are kept here
too.

Body:

```json
{ "older_than_days": 30, "statuses": ["ended", "failed"] }
```

- `older_than_days` (required, an integer ≥ 0) — a session matches when its most
  recent activity is at least this many days ago. Its most recent activity is
  the session list's recency key: the time of its last message, or its creation
  when it has none (`COALESCE(last_activity_at, created_at)`). `0` matches every
  closed session regardless of age.
- `statuses` (optional, default both) — how the session ended. `ended` is a
  session whose launch bound and that is now closed. It matches the rows whose
  `status` is `active` as well as `ended`: a row keeps `active` after its
  session closes (whether a session is open is not stored in the row), so the
  open ones among them are told apart only when the removal runs, and skipped
  as below. `failed` matches the rows whose `status` is `failed`, a launch that
  ended without binding. An empty list matches nothing.

An open or still-starting session is never removed, even when its row matches:
the single removal's two refusals stand, and the bulk removal reports such a
session as skipped instead of failing. A session whose removal fails for any
other reason is skipped too, and the rest are still removed. `session_removed`
is broadcast for each removed session, as the single route does.

Two sessions can share one worktree (the second was started on the first one's
branch). Removing them one at a time, the first one's removal keeps the
worktree because the second still works in it, and the second's removes it. So
once every matching session is removed, each one whose worktree was kept only
for another session is revisited under the same rule: its merged `delta-<id>`
branch is deleted when the worktree has gone, and the worktree itself is
removed when no remaining session works in it. Delta's clone is settled the
same way: two sessions of the batch that worked from one clone leave it to the
second's removal, and a clone kept only because a later session of the batch
still used it is considered again once the batch is done. `kept` then lists
only what is left: an item the batch removed is not listed, and an item two
sessions kept is listed once, against the session it says the most about.

- **200**:

  ```json
  {
    "removed": 2,
    "removed_ids": ["0198c0de-…", "0198c0df-…"],
    "skipped": [
      { "session_id": "0198c0e0-…", "reason": "open", "detail": null }
    ],
    "kept": [
      {
        "session_id": "0198c0df-…",
        "kind": "worktree",
        "target": "/home/u/.delta/worktrees/x7c1-delta-0198c0df-…",
        "reason": "dirty",
        "detail": null
      },
      {
        "session_id": "0198c0df-…",
        "kind": "branch",
        "target": "delta-0198c0df-…",
        "reason": "worktree_kept",
        "detail": null
      }
    ],
    "removed_clones": ["/home/u/.delta/repos/x7c1/delta"]
  }
  ```

  `removed_ids` are oldest first. `removed_clones` are the paths of Delta's
  clones the removal took with it, in removal order. `skipped[].reason` is `open`, `starting`,
  `gone` (removed by something else in the meantime) or `failed`, with the error
  in `detail`. `kept` lists what the removed sessions left on disk: `kind` is
  `worktree`, `branch`, `trust_entry` (Claude Code's entry for a directory in
  `~/.claude.json`) or `clone` (Delta's own clone, under its home), `target`
  the path or branch name, and `reason` one of `dirty`, `unmerged`,
  `not_created_by_delta`, `worktree_kept`, `in_use_by_another_session`,
  `unpushed_commits`, `stash`, `worktree_left` (the last three for a clone, as
  [`DELETE /api/sessions/{id}`](#delete-apisessionsid) describes) or `failed`
  (with the error in `detail`).
- **400** / **422** — the body is malformed, or `older_than_days` is missing or
  negative.
- **500** — the query for the matching sessions failed; nothing was removed.

### `GET /api/sessions/prune`

Preview [`POST /api/sessions/prune`](#post-apisessionsprune): the sessions it
would remove now, without removing anything, so the browser can say how many
before the user confirms. The criteria travel in the query string:
`older_than_days` (required) and `statuses`, a comma-separated list
(`?older_than_days=30&statuses=ended,failed`; absent means both). Open and
still-starting sessions are not counted, since the removal would skip them.

- **200**:

  ```json
  { "count": 2, "session_ids": ["0198c0de-…", "0198c0df-…"] }
  ```

  `session_ids` are oldest first.
- **400** — `older_than_days` is missing or negative, or `statuses` names an
  unknown status.

### `POST /api/sessions/{id}/interrupt`

Abort the session's in-flight turn without closing it.

For a terminal-less (Codex) session this drives the adapter's interrupt on the
provider's wire; the resulting `turn_interrupted` settles over the WebSocket
event stream, so nothing is reported synchronously here. For a pane-backed
(Claude) session, a closed session, or an unknown id this is a well-defined
no-op: Claude's turn interrupt is TUI-driven (`Escape` in the pane), which
[`/stop-turn`](#post-apisessionsidstop-turn) injects, and this route
deliberately does not duplicate it.

- **204 No Content** — the interrupt was delivered, or there was nothing to
  interrupt.
- **500** — the provider's transport failed while delivering the interrupt.

### `POST /api/sessions/{id}/stop-turn`

Stop a Claude session's running turn. Delta injects `Escape` into the session's
pane — the same keystroke the user would press in the terminal, and the one a
dispatched send's cancel injects — then keys that empty the composer, and then
ends the turn on its own side at once, without waiting for Claude Code to
confirm it.

Not waiting is the point. When Claude is streaming a reply, the Escape
interrupts it and Claude Code writes a `[Request interrupted by user]` marker
to the transcript. But when the prompt had submitted and no reply had streamed
yet, Claude Code drops the prompt and leaves no trace of the cancel — no `Stop`
hook (it fires none on a user interrupt) and no interrupt marker — so nothing
would ever end the turn and every later send would wait `queued` behind it.
That happens whether the Escape comes from this endpoint or from the user in
the pane, so this endpoint is also how a turn left "in progress" that way is
recovered: the keys then land on an idle composer.

The composer is emptied because Claude Code puts a prompt it dropped that way
back into the composer, and the next send typed there would be spliced into it.
The keys are `Space`, `Escape`, `Escape`: a second `Escape` in a row clears a
composer holding text whole, and the `Space` makes sure it holds some, since a
double `Escape` on an empty composer opens Claude Code's rewind menu instead.
`Ctrl+C` is not used: Claude Code takes any `Ctrl+C` as the first of the two
presses that exit it, so a `Ctrl+C` the user pressed in the pane right after
Stop would end the session.

The turn ends exactly as an ingested interrupt marker would end it: the turn
returns to idle, a send the turn carried is settled as delivered, and
`turn_interrupted` is broadcast for the turn's thread. The oldest `queued` send
then dispatches at once, broadcast as `send_dispatched`. An interrupt marker
Claude Code writes afterwards for the same Escape is recognised as this stop's
and does not end the next turn or broadcast a second `turn_interrupted`.

- **204 No Content** — the keys were injected and the turn ended.
- **404** — no session with that id.
- **409** (body `code: "turn_not_stoppable"`) — Delta holds no turn to stop,
  and nothing was sent to the pane: no turn is in progress; a dispatched send
  is still awaiting its echo (cancel that send instead, see
  [sends.md](sends.md)); the session is not open; or the session is
  terminal-less (Codex), which is stopped with
  [`/interrupt`](#post-apisessionsidinterrupt).
- **500** — the keys could not be injected into the pane. The turn is left
  in progress, since Claude may not have been stopped.

## Threads and messages

### `GET /api/sessions/{id}/threads`

List a session's thread tree, ordered by creation (ascending `id`). The session
list already carries every listed session's threads; the browser reads this one
for the focused session, to refresh its tree at once after a branch send or a
turn.

- **200**:

  ```json
  { "threads": [ /* Thread, ... */ ] }
  ```

- **404** — no session with that id. An unknown id is reported rather than
  answered with an empty list, so "no threads yet" is distinguishable from "no
  such session".

### `GET /api/threads/{id}/messages`

Return a thread's messages, ordered by `seq`. Thread ids are globally unique, so
this is not scoped by session.

- **200**:

  ```json
  { "messages": [ /* Message, ... */ ] }
  ```

- **400** — the `{id}` path segment is not an integer.
- **404** — no thread with that id.
