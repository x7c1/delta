use std::time::Instant;

use delta_model::Session;

use crate::error::{Error, Result};
use crate::interactor::session_actor::actor::SessionContext;
use crate::interactor::session_actor::runtime::{OpenHandle, ResumingSession};
use crate::ports::{pane_for, GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};

use super::RESUME_FLAG;

impl<T, X, S, W, G> SessionContext<'_, T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Resume a closed but known session under a fresh tmux session — or, when
    /// the row remembers a pane that is still running (it survived a restart of
    /// Delta), adopt that pane instead, so a conversation is never driven by
    /// two `claude` processes at once (see the `adopt_pane` module).
    ///
    /// The conversational `session_id` is known up front, so this mints a fresh
    /// token, re-writes the settings file (at Delta's own path, not the session
    /// cwd; the port is idempotent), issues the session a fresh board
    /// credential, launches `claude --settings <file> --resume <id>` (with that
    /// credential, see `claude_command`) in the stored cwd, and binds the new
    /// pane to the session immediately. A stored cwd that no longer exists is rebuilt first as a
    /// worktree on the session's branch, at the same path (see the
    /// `rebuild_worktree` module). Resuming an already-open session is a no-op
    /// (the double-open guard). A terminal-less **adapter-backed** session
    /// (e.g. Codex) takes a separate branch at the top: it has no pane to open,
    /// so it resumes over the adapter (`thread/resume`) when closed and no-ops
    /// when live, leaving the Claude pane/`--resume` path below byte-for-byte
    /// unchanged.
    ///
    /// It does **not** dispatch the first prompt here. `claude --resume` needs a
    /// couple of seconds to replay the transcript before its TUI can accept input
    /// — far longer than any safe fixed settle — so the resumed pane is recorded
    /// as not-yet-ready ([`SessionRuntime::start_resuming`]) and the caller's
    /// first keystroke is held by `enqueue_into_open` until the resume's
    /// `SessionStart(source=resume)` fires (which only *marks* it ready, because
    /// that hook blocks `claude` until it returns) and is then typed a beat later
    /// by the resume tick, once `claude` has left the hook and is input-ready.
    /// This closes the stall where the first keystroke landed before the cold
    /// pane was ready and was silently lost (no `UserPromptSubmit`, stuck
    /// "pending" forever). A resume that never becomes ready is failed by the
    /// watchdog (see the reap tick).
    ///
    /// [`SessionRuntime::start_resuming`]: crate::interactor::session_actor::runtime::SessionRuntime::start_resuming
    ///
    /// Before returning, the existing transcript is synced so the DB's message
    /// rows and read cursor catch up to whatever Claude Code already wrote for
    /// this conversation. This matters because the resume's first
    /// `UserPromptSubmit` resolves thread context from already-persisted history:
    /// `thread_switch_context` reads [`ThreadStore::latest_user_thread`](crate::ports::ThreadStore::latest_user_thread)
    /// and [`Self::sync_transcript`] seeds `carry_thread` from it. If the DB were
    /// behind the transcript at that first prompt (a cold/just-restored DB, or
    /// any DB-behind-transcript state), `latest_user_thread` would report `None`,
    /// mis-seeding `carry_thread` to `main` and mis-attributing any leading
    /// non-user line of the resumed batch. Catching up here, before
    /// `claude --resume` can produce a new prompt hook, makes the user's actual
    /// last thread visible on that first prompt. The sync is cursor-based
    /// idempotent (and mailbox-ordered), so it never double-ingests.
    pub(in crate::interactor) async fn open_session(&mut self) -> Result<()> {
        let id = self.id;
        let session = self
            .store
            .session(id)
            .await?
            .ok_or_else(|| Error::SessionNotFound(id.as_str().to_owned()))?;

        // Terminal-less (adapter-backed, e.g. Codex): there is no pane to open.
        // The registry predicate — not the provider's identity — decides the
        // branch, so any provider whose registered factory declares an
        // adapter-backed launch takes it. Reconnect the adapter by resuming its
        // provider thread when the session is closed (its in-process binding
        // was lost, e.g. across a server restart), and no-op when it is already
        // live. The Claude pane/`--resume` path below is untouched — this only
        // branches a structured provider away from it.
        if let Some(factory) = self.adapter_backed_factory(session.provider) {
            if self.state.open_agent().is_none() {
                self.resume_adapter_agent(&factory, &session).await?;
            }
            return Ok(());
        }

        // Double-open guard: if already open, route to the existing pane.
        if self.state.handle().is_some() {
            return Ok(());
        }

        // Never-double-launch backstop: the row may remember a pane whose
        // agent is still running — it survived a restart of Delta and boot did
        // not (or could not) re-adopt it. Resuming would start a second
        // `claude` on the same conversation next to it, so that pane is
        // adopted instead. Checked before the resume gate: a live agent needs
        // no transcript to be reached.
        if self.adopt_remembered_pane_if_alive(&session).await? {
            return Ok(());
        }

        // Resume gate: `claude --resume <id>` replays from the local JSONL
        // transcript, so a missing transcript makes resume impossible. tmux
        // would still report a clean spawn (it only checks `new-session`'s
        // exit code, which is 0 before claude's own resume failure surfaces),
        // leaving the UI stuck on a "waiting" pending row that never clears.
        // Refuse here — before minting a token, writing settings, or spawning
        // — so no pane is created and no optimistic send is enqueued.
        // A session still `spawning` has no transcript path at all (the
        // first hook never bound it), so it is equally unresumable. A
        // transcript Claude Code moved while Delta was not following it is
        // found and followed first (see `resumable_session`), so the resume
        // runs from the session's re-pointed row.
        let Some(session) = self.resumable_session(session).await? else {
            return Err(Error::ResumeUnavailable(id.as_str().to_owned()));
        };

        // A cwd removed while the session was closed — typically a git
        // worktree — is checked out again at the same path from the branch
        // the session records, since `claude --resume` finds the transcript
        // and the folder trust by that path. A session that names no branch
        // is refused before anything is created (see `rebuild_worktree`).
        self.rebuild_vanished_worktree(&session).await?;
        // Whatever the rebuild did, a cwd that still does not exist would have
        // tmux start the resumed pane in the home directory; refuse before
        // minting a token, writing settings, or spawning.
        self.ensure_launch_dir_exists(&session.cwd).await?;

        let token = self.minter.mint_free(&self.tmux).await?;
        let workdir = session.cwd.clone();
        // Re-write the settings file before resuming, in case the port is
        // fresh or the file was lost. It lives at a Delta-owned path, not in
        // `workdir`, so resuming in a real project never touches that
        // project's own `.claude/settings.json`.
        self.write_session_settings().await?;
        // Refresh Claude Code's pre-accepted keys when resuming in a Delta
        // worktree that is already trusted — trust is per directory, so a
        // worktree trusted at its launch is not asked about again. Seed before
        // launching so a failure aborts the resume cleanly with no pane
        // created. Nothing is pre-accepted for a directory that is not trusted
        // yet, nor for one outside Delta's worktree base: those keep Claude
        // Code's own dialog (see [`super::is_under_worktree_base`] and the
        // `launch_trust` module for why).
        if self.git_worktree.repo_root(&workdir).await?.is_some()
            && super::is_under_worktree_base(&self.worktree_base, &workdir)
            && self.git_worktree.is_dir_trusted(&workdir).await?
        {
            self.git_worktree.ensure_dir_trusted(&workdir).await?;
        }
        // Issue the session its board credential (a fresh token, replacing
        // the one its last life held) and compose the argv around it. A
        // credentials file that cannot be written fails the resume here,
        // before any pane exists.
        let command = self.claude_command(
            id,
            &token,
            &workdir,
            &[RESUME_FLAG.to_owned(), id.as_str().to_owned()],
        )?;
        self.tmux
            .create_session(token.as_str(), &workdir, &command)
            .await?;
        let pane = pane_for(token.as_str());
        self.state
            .bind(OpenHandle::launched(token.clone(), pane.clone()));
        self.remember_bound_pane().await;
        self.record_opening().await;
        // Record the resume as not-yet-ready: the pane is bound, but the
        // first prompt is held until `SessionStart(source=resume)` confirms
        // the cold TUI can accept input. `enqueue_into_open` parks the
        // keystroke here (via `hold_first_prompt`); `SessionStart(resume)`
        // marks it ready and the resume tick types it a beat later; the
        // watchdog fails the resume if readiness never arrives. A resume with
        // no following send leaves `held_prompt` `None` — readiness just
        // clears the gate. `ready_at` starts `None` (not yet ready).
        self.state.start_resuming(ResumingSession {
            token: token.clone(),
            pane,
            held_prompt: None,
            created_at: Instant::now(),
            ready_at: None,
        });

        // The session was closed until this resume, and a closed session has no
        // turn in flight — but its last life may have left stale turn state
        // behind (e.g. a `claude` that ended mid-turn without ever delivering a
        // `Stop`). Feed `Close` now so the resumed session starts from a clean
        // `Idle` (any stale outstanding send is swept) instead of deferring its
        // first prompt behind a phantom turn forever.
        self.apply_turn_input(crate::turn::TurnInput::Close).await?;

        // Catch the DB up to the existing transcript before the resume's first
        // prompt can arrive, so thread context resolves against the user's real
        // last thread rather than a DB-behind `None`. The sync runs on this
        // same actor, so it is already ordered against the hooks.
        self.sync_transcript(&session).await?;
        // The previous process's background subagents ended with it; drop
        // their launch rows so a later re-adoption of this session's pane does
        // not light them again (see `restore_running_subagents`).
        self.forget_subagents_of_the_previous_process().await;
        Ok(())
    }

    /// Date the session's opening now ([`SessionRecordStore::record_session_opened`]),
    /// once a resume — or the adoption of a remembered pane that the open runs
    /// instead ([`Self::adopt_remembered_pane_if_alive`]) — has bound it, so
    /// the open head of the session list places it after every session opened
    /// before it. Re-adopting panes at boot is not an opening and does not
    /// call this: those sessions were open before the restart and keep their
    /// place.
    ///
    /// Like [`Self::remember_bound_pane`], a failed write does not undo the
    /// open: the session is open and works, and only its place in the list
    /// is off (it keeps its previous opening's), so the failure is logged
    /// rather than handed to a caller that has already committed to the
    /// binding.
    ///
    /// [`SessionRecordStore::record_session_opened`]: crate::ports::SessionRecordStore::record_session_opened
    pub(in crate::interactor) async fn record_opening(&self) {
        if let Err(err) = self.store.record_session_opened(self.id).await {
            tracing::warn!(
                session_id = %self.id,
                error = %crate::with_causes(&err),
                "could not record when the session was opened again; it works, \
                 but the session list keeps it at its previous place"
            );
        }
    }

    /// The session row to resume from, or `None` when its transcript is gone
    /// and `claude --resume` would have nothing to replay.
    ///
    /// A stored transcript that is still on disk is the common case. One that
    /// is missing may have been moved by Claude Code while Delta was not
    /// following the session — it entered a worktree while closed, or while
    /// Delta was down — so no hook ever reported the new path. The move keeps
    /// the file name and only changes the project directory, so the session's
    /// `<session id>.jsonl` is looked up under the transcript root and, when
    /// found, followed exactly as a hook-reported move is
    /// ([`Self::follow_relocated_transcript`]): same confinement, cursor rule,
    /// and working directory from its `relocated` line. The re-read row then
    /// carries that working directory, which is where `claude --resume` must
    /// run for Claude Code to find the transcript. Without a configured
    /// transcript root there is nowhere confined to look, so the resume is
    /// refused as before.
    async fn resumable_session(&mut self, session: Session) -> Result<Option<Session>> {
        let Some(stored) = session.transcript_path.as_deref() else {
            return Ok(None);
        };
        if self.transcript.exists(stored).await? {
            return Ok(Some(session));
        }
        let Some(root) = self.transcript_root.clone() else {
            return Ok(None);
        };
        let Some(found) = self
            .transcript
            .find_session_transcript(&root, self.id.as_str())
            .await?
        else {
            return Ok(None);
        };
        if !self.follow_relocated_transcript(stored, &found).await? {
            return Ok(None);
        }
        tracing::info!(
            session_id = %self.id,
            from = %stored,
            to = %found,
            "resuming a session whose transcript moved while Delta was not \
             following it; re-pointed it at the moved file"
        );
        self.store.session(self.id).await
    }
}
