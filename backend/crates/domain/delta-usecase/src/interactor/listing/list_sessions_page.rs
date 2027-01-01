use std::collections::{HashMap, HashSet};

use delta_model::{SessionId, Thread};

use crate::error::{Error, Result};
use crate::ports::{GitWorktree, SessionPageRow, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::session_listing::SessionListing;
use crate::session_page::SessionPage;
use crate::session_page_cursor::SessionPageCursor;
use crate::turn::TurnState;
use crate::Interactor;

impl<T, X, S, W, G> Interactor<T, X, S, W, G>
where
    T: TmuxDriver + 'static,
    X: Transcript + 'static,
    S: SessionStore + 'static,
    W: Workspace + 'static,
    G: GitWorktree + 'static,
{
    /// One page of the session list, ordered **open-first**, with an
    /// opaque-able cursor to fetch the next page.
    ///
    /// Every session that currently has a live pane leads the list, then every
    /// closed one. The live head is in the order its sessions were opened,
    /// oldest first (`opened_at` ASC, `id` ASC): `opened_at` is written when a
    /// session is created and again each time it is reopened, and never on new
    /// messages, so the open rows hold their places while agents work in
    /// several of them at once, and a session just started or reopened is
    /// listed below them all instead of shifting them down. The closed stream is
    /// most-recently-active first (`recency` DESC, `created_at` DESC, `id`
    /// DESC, where `recency` is `last_activity_at` falling back to
    /// `created_at`). A closed session is never the thing the user is about to
    /// act on, so it never outranks a live one however recently its transcript
    /// was touched. "Live" is wider than
    /// `open`: a spawn still in flight counts (it pages as `open: false` until
    /// its first hook binds it), so a just-started session is listed at the
    /// bottom of the live head from the moment it is accepted, and stays there
    /// once it binds, rather than joining the head seconds later.
    ///
    /// Liveness is process-runtime state the registry owns, not a SQL column,
    /// so the ordering is assembled here rather than pushed into the query —
    /// which also keeps the store's recency `ORDER BY` served by its expression
    /// index. Two phases:
    ///
    /// 1. On the first page only (`cursor: None`), the live sessions' rows are
    ///    fetched by id ([`SessionRecordStore::list_sessions_by_ids`](crate::ports::SessionRecordStore::list_sessions_by_ids)) and emitted
    ///    first. The set is bounded by the number of live panes.
    /// 2. Every page then draws from the store's recency stream, over-fetching
    ///    by the live count and dropping the live rows, so at least `limit`
    ///    closed rows come back whenever that many remain. The `next` cursor
    ///    names the last **kept** row and is `Some` only when `limit` closed
    ///    rows were kept — a short page is the end of the stream.
    ///
    /// So the first page carries every live session plus up to `limit` closed
    /// ones, and later pages carry closed sessions only.
    ///
    /// Liveness is snapshotted per call, so a session whose state flips
    /// mid-walk can be listed twice or not at all. Closing between two fetches
    /// duplicates it: it led page one as live and, now closed, is no longer
    /// filtered out of a later page's stream. Opening between two fetches drops
    /// it: it is filtered out of the later page's stream while the live head
    /// that would carry it rode on page one. Neither is corrected here — the
    /// browser invalidates the whole list on `session_opened` /
    /// `session_closed`, which is exactly when either can happen, so the walk
    /// restarts against a fresh snapshot immediately.
    pub async fn list_sessions_page(
        &self,
        cursor: Option<SessionPageCursor>,
        limit: u32,
    ) -> Result<SessionPage> {
        let live_ids = self.live_session_ids().await;
        let live: HashSet<SessionId> = live_ids.iter().cloned().collect();

        let mut rows = Vec::new();

        // Phase 1 — the live head, first page only. Later pages resume inside
        // the closed stream, which these rows are excluded from, so emitting
        // them again would duplicate them.
        if cursor.is_none() {
            rows.extend(self.store.list_sessions_by_ids(&live_ids).await?);
        }

        // Phase 2 — the closed stream. Over-fetch by exactly the live count so
        // that dropping the live rows still leaves `limit` closed ones whenever
        // that many remain; a page is short only when the stream is exhausted.
        let closed = self
            .store
            .list_sessions_page(cursor, limit.saturating_add(live.len() as u32))
            .await?;
        let mut kept = 0;
        let mut last_kept = None;
        for row in closed {
            if kept == limit {
                break;
            }
            let (session, last_activity_at) = &row;
            if live.contains(&session.id) {
                continue;
            }
            last_kept = Some(SessionPageCursor {
                recency: last_activity_at
                    .clone()
                    .unwrap_or_else(|| session.created_at.clone()),
                created_at: session.created_at.clone(),
                id: session.id.as_str().to_owned(),
            });
            rows.push(row);
            kept += 1;
        }

        // The next cursor names the last kept row's sort key in the closed
        // stream — never the last row *fetched*, which may be a dropped live one
        // or an over-fetched extra. It is meaningful only when the closed
        // portion came back full; a short/last page yields `None`.
        let next = if kept == limit { last_kept } else { None };

        // Every row carries its session's threads. They are read for the whole
        // page in one store query, never one per row: the navigator draws each
        // row's thread tree from them, so a per-row read here would only move
        // the per-row request the list exists to avoid behind the endpoint.
        let ids: Vec<SessionId> = rows.iter().map(|(session, _)| session.id.clone()).collect();
        let mut threads_by_session: HashMap<SessionId, Vec<Thread>> = HashMap::new();
        for thread in self.store.list_threads_by_session_ids(&ids).await? {
            threads_by_session
                .entry(thread.session_id.clone())
                .or_default()
                .push(thread);
        }

        let mut listings = Vec::with_capacity(rows.len());
        for row in rows {
            let threads = threads_by_session.remove(&row.0.id).unwrap_or_default();
            let is_live = live.contains(&row.0.id);
            listings.push(self.listing_for(row, threads, is_live).await?);
        }

        Ok(SessionPage { listings, next })
    }

    /// Enrich one store row into a [`SessionListing`]: attach its threads, its
    /// trunk thread and the live state the registry owns (its `open` flag and
    /// whether it holds an unbound attachable pane) — process-runtime data, not
    /// SQL columns.
    ///
    /// The trunk is derived from `threads` (every thread of the session, as the
    /// batch read returned them) by the same rule the store's main-thread lookup
    /// applies ([`Thread::trunk_of`]), so a row costs no store call of its own.
    /// A session without one is a broken row, the same failure that lookup
    /// reports.
    ///
    /// Both runtime facts come from one actor query
    /// ([`Interactor::listing_state_for`]), not a round-trip each, so the pair
    /// the row carries is a consistent snapshot.
    ///
    /// A live row (`is_live`) also carries its turn and running subagents, read
    /// through the same live-state query the sends envelope uses
    /// ([`Interactor::live_state_for`]), so the list, `/sends` and the turn
    /// events all name the same turn and thread. A closed row is idle with
    /// nothing running by definition, so it costs no second actor query — the
    /// extra round-trips are bounded by the number of live panes, as the live
    /// head itself is.
    async fn listing_for(
        &self,
        row: SessionPageRow,
        threads: Vec<Thread>,
        is_live: bool,
    ) -> Result<SessionListing> {
        let (session, last_activity_at) = row;
        let main_thread_id = Thread::trunk_of(&threads)
            .map(|thread| thread.id)
            .ok_or_else(|| {
                Error::store_message(format!(
                    "session {} has no main thread",
                    session.id.as_str()
                ))
            })?;
        let state = self.listing_state_for(&session.id).await;
        let (turn, in_progress_thread, running_subagents) = if is_live {
            let live = self.live_state_for(&session.id).await;
            (live.turn, live.in_progress_thread, live.running_subagents)
        } else {
            (TurnState::Idle, None, Vec::new())
        };
        Ok(SessionListing {
            session,
            open: state.open,
            pane_starting: state.pane_starting,
            hooks_unreachable: state.hooks_unreachable,
            agent_settings_confirmation: state.agent_settings_confirmation,
            main_thread_id,
            threads,
            last_activity_at,
            turn,
            in_progress_thread,
            running_subagents,
        })
    }
}
