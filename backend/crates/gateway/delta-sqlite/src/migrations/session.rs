//! The `session` table: one row per conversation Delta knows about, plus the
//! index the session list's recency ordering is served by.
//!
//! **Status lifecycle.** A Delta-launched session is INSERTed as `'spawning'`
//! when the id is minted (before `claude` is up), flips to `'active'` when the
//! first hook binds the spawn, and becomes `'failed'` if the launch ends without
//! ever binding — it broke, the watchdog reaped it past its deadline, or the
//! user closed it while it was still starting. The row is KEPT in that state,
//! with everything the launch recorded (its `cwd`, repository, branch, PR
//! number, `failure_reason`, and its `send` rows), so the failure is something
//! the user can open and act on rather than a row that silently disappears.
//! `transcript_path` is NULL while `'spawning'`, and stays NULL on a `'failed'`
//! row: the path is owned by Claude Code and only learned from the first hook,
//! which a never-bound launch never produced.
//!
//! **Preparing is `'spawning'` with an awaited repository.** A session started
//! from a repository Delta has no clone of yet is INSERTed `'spawning'` with
//! `awaited_repository` set, and the store reads such a row as the domain's
//! `preparing` status (`STATUS_EXPR` in the session store). When the clone is
//! ready the launch's snapshot is written over the row and
//! `awaited_repository` is cleared, so it reads `'spawning'` like any other
//! launch from there on. The column, rather than a new `status` value, is
//! what keeps the step additive: `status` is pinned by a `CHECK`, which only a
//! table rebuild could widen. `mark_session_failed` matches `'spawning'`, so a
//! preparing row fails the same way (keeping its awaited repository as the
//! record of what it waited for).
//!
//! **`last_activity_at` is denormalized on purpose.** It is a copy of the
//! session's most recent message timestamp (`MAX(message.created_at)`),
//! maintained on every message upsert, and NULL while the session has no
//! timestamped message. The session-list page query orders by it directly so
//! the ordering is index-backed (`ix_session_recency`) and a LIMIT truly bounds the
//! work, instead of recomputing recency for every session with a correlated
//! subquery and sorting the whole table. The navigator's recency key is
//! `COALESCE(last_activity_at, created_at)`, so a message-less session still
//! sorts on its own `created_at`.
//!
//! Recency is the only key the paged stream sorts on. The list the browser sees
//! is open-first — live sessions, in the order they were opened (oldest
//! first), ahead of closed ones by recency — but liveness is process-runtime
//! state, so that grouping is layered on in the usecase and deliberately kept
//! out of the `ORDER BY` this index serves. The live head is read by id (a
//! handful of rows bounded by the live panes) and sorted on `opened_at`, which
//! needs no index. The
//! remembered pane below is not a liveness column: it says which pane to look
//! for after a restart, and whether that pane still exists is only known by
//! asking tmux.
//!
//! **`ix_session_recency` is an expression index**, on
//! `COALESCE(last_activity_at, created_at)` — the navigator's recency key —
//! so the page query's `ORDER BY COALESCE(last_activity_at, created_at) DESC,
//! created_at DESC, id DESC` is satisfied by walking the index in order and
//! stopping after LIMIT rows. A plain `(last_activity_at, created_at, id)`
//! index would NOT match, because the sort key is the COALESCE expression, not
//! the bare column.
//!
//! **Column notes.**
//!
//! - `branch_at_launch` / `repo_root` are a spawn-time snapshot of the local git
//!   branch checked out in `cwd` and the repository root that contained it. Both
//!   are NULL when the launch directory was not inside a git repo (or HEAD was
//!   detached), and on any row written before the columns existed — the
//!   navigator's frontend falls back to the cwd basename then. There is no
//!   backfill: we cannot recover what `git rev-parse` would have reported at the
//!   historical spawn moment.
//! - `requested_workdir` is the user-selected launch directory, before any
//!   worktree resolution. For a worktree-on spawn `cwd` holds the auto-generated
//!   worktree path (under `$DELTA_WORKTREE_BASE`) while this holds the dir the
//!   user actually picked (which is also the worktree's `repo_root`); for a plain
//!   spawn it equals `cwd`. NULL for sessions an older version started without
//!   a selected workdir and for sessions that predate the column. The Recent
//!   dirs query groups on `COALESCE(requested_workdir, cwd)` so worktree-managed
//!   paths drop out and legacy rows still appear by their `cwd`.
//! - `repository_display_name` is a spawn-time short repository identity label
//!   (e.g. `org/repo`), derived from the launch directory's `origin` URL and
//!   falling back to the working-tree basename when no origin is configured.
//!   NULL when the launch directory is not a git repo, or for sessions that
//!   predate the column — the navigator renders the cwd basename instead. Stored
//!   separately from `repo_root` because `repo_root` is the working-tree path
//!   (different per linked worktree) while this label is the cross-worktree
//!   repository identity.
//! - `provider` names which AI agent backs the session. `'claude'` for every
//!   session Delta has launched to date (Claude Code in a tmux PTY); other
//!   providers (e.g. `'codex'`, driven via the `codex app-server` JSON-RPC
//!   transport) select a different adapter. `NOT NULL DEFAULT 'claude'` so a row
//!   written before the column existed, and any insert that does not name a
//!   provider, keeps the historical meaning.
//! - `provider_session_id` is the provider's own identifier for the underlying
//!   conversation, when the provider (not Delta) mints it — e.g. Codex's
//!   `thr_...` returned from `thread/start`. NULL for a Claude session, whose
//!   conversation id IS the Delta-minted `session.id` (pinned via
//!   `--session-id`), and for any session that predates the column.
//! - `provider_thread_id` is the provider's thread identifier. A Delta session
//!   maps 1:1 onto a Codex thread, so for Codex this currently equals
//!   `provider_session_id`; it is kept as a distinct column so a future
//!   many-threads-per-session provider has a home for it. NULL for Claude and
//!   for rows that predate the column.
//! - `pull_request_number` is a spawn-time snapshot of the GitHub pull request
//!   the session was opened from — the number the user picked on the new-session
//!   screen's PR tab. Like `branch_at_launch` / `repository_display_name` it is
//!   written once, by the spawning insert, and never updated on resume. NULL for
//!   a session started from the Repository/Directory tab, for a session created
//!   by a hook-registered `claude` that Delta did not spawn (that path knows no
//!   launch context at all), and for every row that predates the column. There
//!   is no backfill: nothing records which PR a historical session came from.
//!   Only the number is stored — the PR's web URL is rebuilt from
//!   `repository_display_name`, which for a PR-picked session names the very
//!   same GitHub repository (Delta's PR listing is `github.com`-only).
//! - `failure_reason` is why a `'failed'` session's launch ended, when Delta
//!   could name a cause: the launch preparation's own error text, or — for a
//!   launch the user cancelled by closing a still-starting session — the
//!   sentence naming that close. NULL for every other status, for the
//!   watchdog-shaped endings that observe only silence (a launch that exited, a
//!   spawn that never bound), and for rows written before the column existed.
//!   It is written once, by the cleanup that marks the row `'failed'`.
//! - `tmux_session` / `tmux_pane` / `hooks_unreachable` are the **remembered
//!   pane**: where a pane-backed (Claude) session's agent is running while the
//!   session is bound. The agent's tmux pane outlives the Delta process, so a
//!   restarted Delta reads these to re-adopt the pane instead of resuming the
//!   conversation into a second one. `tmux_session` is the Delta-minted tmux
//!   session name (`delta-<n>`), `tmux_pane` the pane it addresses
//!   (`delta-<n>:0.0`), and `hooks_unreachable` is `1` when the agent was
//!   re-adopted by a process whose hook endpoint differs from the one it was
//!   launched with, so its hooks no longer arrive. Written whenever a pane is
//!   bound and reset (NULL, NULL, 0) when the session is torn down. NULL for a
//!   closed session, a launch that never bound, an adapter-backed session
//!   (which has no pane), and every row that predates the columns.
//! - `closed_reason` is why Delta closed a session on its own — for instance
//!   because the desktop app moved to a new port while the session's agent
//!   kept calling the old one — shown on the closed session's screen. Written
//!   by that close and cleared whenever a pane is bound again (in the same
//!   write as the remembered pane). NULL for every other session, and for
//!   rows written before the column existed.
//! - `awaited_repository` is the `owner/repo` a session started from a
//!   repository waits for Delta to clone, while it does (see the status note
//!   above), and kept on a row whose preparation failed. NULL for every
//!   session that waits for no clone, for every launched session, and for
//!   rows written before the column existed; a `CHECK` allows it on
//!   `'spawning'` and `'failed'` rows only.
//! - `opened_at` is when the session was last opened: written with
//!   `created_at` when the row is inserted, and again each time a closed
//!   session is opened — resumed, or opened on the pane it remembers when that
//!   pane kept running across a restart of Delta. Re-adopting surviving panes
//!   at startup is not an opening and leaves it, so the open sessions keep
//!   their order through a restart. Unlike every other timestamp it has millisecond
//!   resolution (`YYYY-MM-DDTHH:MM:SS.mmmZ`), so a session resumed in the same
//!   second another was started still sorts after it. Rows from before the
//!   column are backfilled from their `created_at` (the fraction `.000`), so
//!   the open sessions keep the relative order they had.

use super::Step;

/// The `session` table's history: the v3 baseline table, its recency index, the
/// v7 pull-request snapshot column, the v9 failure reason, the v10
/// remembered pane, the v11 close reason, the v20 awaited repository, and the
/// v22 opening time.
pub(super) const STEPS: &[Step] = &[
    Step::additive(
        3,
        "\
CREATE TABLE IF NOT EXISTS session (
  id                TEXT PRIMARY KEY,
  cwd               TEXT NOT NULL,
  transcript_path   TEXT,
  title             TEXT,
  status            TEXT NOT NULL
                      CHECK (status IN ('spawning','active','ended','failed')),
  created_at        TEXT NOT NULL,
  last_activity_at  TEXT,
  branch_at_launch  TEXT,
  repo_root         TEXT,
  requested_workdir TEXT,
  repository_display_name TEXT,
  provider TEXT NOT NULL DEFAULT 'claude',
  provider_session_id TEXT,
  provider_thread_id TEXT
) STRICT;",
    ),
    Step::additive(
        3,
        "\
CREATE INDEX IF NOT EXISTS ix_session_recency
  ON session(COALESCE(last_activity_at, created_at) DESC, created_at DESC, id DESC);",
    ),
    // v7: the PR a session was opened from. Nullable with no default, so every
    // existing row reads NULL — "this session was not started from a PR (or
    // predates the column)", which is exactly what the navigator renders as an
    // empty slot.
    Step::additive(
        7,
        "ALTER TABLE session ADD COLUMN pull_request_number INTEGER;",
    ),
    // v9: why a failed launch ended. Nullable with no default, so every
    // existing row reads NULL — "no cause recorded", which is also what a
    // watchdog-shaped failure writes, and what the failed session's screen
    // renders as "Delta did not hear why".
    Step::additive(9, "ALTER TABLE session ADD COLUMN failure_reason TEXT;"),
    // v10: the remembered pane. The two names are nullable with no default,
    // so every existing row reads "no pane remembered" — which is true: no
    // binary before this one recorded where a pane was, so there is nothing a
    // restart could re-adopt from such a row. The flag is a constant-default
    // `NOT NULL`, which `ADD COLUMN` accepts without a backfill.
    Step::additive(
        10,
        "\
ALTER TABLE session ADD COLUMN tmux_session TEXT;
ALTER TABLE session ADD COLUMN tmux_pane TEXT;
ALTER TABLE session ADD COLUMN hooks_unreachable INTEGER NOT NULL DEFAULT 0
  CHECK (hooks_unreachable IN (0, 1));",
    ),
    // v11: why Delta closed a session on its own. Nullable with no default, so
    // every existing row reads NULL — "not closed by Delta", which is true of
    // every row before this binary.
    Step::additive(11, "ALTER TABLE session ADD COLUMN closed_reason TEXT;"),
    // v20: the repository a preparing session waits for. Nullable with no
    // default, so every existing row reads NULL — "waits for no clone", which
    // is true of every row before this binary. A launch clears the column
    // before the row is activated, so the `CHECK` refuses an activation that
    // skipped the launch instead of leaving an `active` row that still names
    // a clone.
    Step::additive(
        20,
        "\
ALTER TABLE session ADD COLUMN awaited_repository TEXT
  CHECK (awaited_repository IS NULL OR status IN ('spawning', 'failed'));",
    ),
    // v22: when the session was last opened. `ADD COLUMN` needs a constant
    // default for a `NOT NULL` column, so it is added with an empty one and
    // every existing row is then backfilled from its own `created_at`, in the
    // column's millisecond form: the open sessions keep the relative order
    // the creation time gave them. A `created_at` the date functions cannot
    // read is copied as it is rather than leaving the row empty. Every insert
    // names the column, so the empty default is never what a row keeps.
    Step::additive(
        22,
        "\
ALTER TABLE session ADD COLUMN opened_at TEXT NOT NULL DEFAULT '';
UPDATE session
  SET opened_at = COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', created_at), created_at);",
    ),
];
