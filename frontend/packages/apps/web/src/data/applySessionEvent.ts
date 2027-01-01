import type { QueryClient } from '@tanstack/react-query';
import type { SessionId, ThreadId } from '@delta/model';
import type { SessionEvent } from '@delta/wire-gen';
import {
  invalidateChangedBoardComments,
  invalidateChangedSessionBoard,
  invalidateDeletedSessionBoard,
  invalidateRepositoriesAndPullRequests,
  invalidateSessions,
  invalidateSessionsCoalesced,
  invalidateSessionSends,
  invalidateSessionThreads,
  invalidateThreadMessages,
  nextFocusedSessionId,
  removeSessionSends,
} from '@delta/api-client';
import { notePersonRevision } from '../features/board/personRevisions';
import { reportUnwatchedSpawnFailure, useLiveStore } from '../store/liveStore';
import { NEW_SESSION_FOCUS, useNavStore } from '../store/navStore';
import { useNotificationStore } from '../store/notificationStore';

/**
 * Route a live `SessionEvent` to the two state homes:
 *
 * - **Query cache** (`@tanstack/react-query`): incremental REST-resource growth.
 *   The `/ws` events do not carry message bodies, so we patch the cache by
 *   invalidating the affected `messages`/`session-threads` queries, which
 *   refetches the freshly-ingested transcript lines. Send-affecting events
 *   (the turn lifecycle, transcript growth, a close) also invalidate the
 *   session's open-send list — the server-side truth behind the send-activity
 *   strip. The turn and subagent events and `transcript_updated` invalidate
 *   the session list too: its rows carry each session's turn and running
 *   subagents, which re-seed the navigator's running indicators, and its last
 *   activity, which orders it. These come in bursts, so they go through
 *   `invalidateSessionsCoalesced`: the list fetch in flight is discarded at
 *   once, but the refetch waits for the burst to end (bounded by a maximum
 *   wait) and answers all of it.
 *   Lifecycle events (`session_registered`/`session_opened`/`session_closed`,
 *   `spawn_failed` for a launch that never bound, and `session_removed` for a
 *   session the user removed) invalidate the session list so a starting,
 *   registered, resumed, closed, failed or removed session's presence, status
 *   and open flag stay in sync. `spawn_pane_ready` invalidates the list too:
 *   the row reads `spawning` on both sides of it, but its `pane_starting` flag
 *   — the browser's only durable record that the launch's pane can be attached
 *   to — flips with it; so does `agent_settings_confirmation_required`, whose
 *   confirmation the row carries. These are rare and refetch at once through
 *   `invalidateSessions` (the workspace's focus reconciliation reads
 *   `isFetching` right after them), which also runs any coalesced refetch
 *   still waiting.
 * - **Nav store** (Zustand): the one event whose session stops existing, and
 *   only when it was the focused one. A `session_removed` hands focus to the
 *   most recently active other open session in the list cache (else the first
 *   other session listed), falling back to the new-session screen when there
 *   is none. A `spawn_failed` moves no focus at all: its session is still
 *   there, now with a screen that explains itself (and a snackbar points at it
 *   when the user is looking elsewhere).
 * - **Live store** (Zustand): ephemeral UI signals that are not REST resources
 *   — turn tracking, the spawn registry, permission notices, unread badges,
 *   per-thread latest activity, external input, and the per-session resuming
 *   marker.
 *
 * Transcript/turn events are scoped to the focused session: `activeThreadId`
 * selects which transcript to refetch and which thread to badge, and
 * `focusedSessionId` selects whose thread tree to refresh. Events for a
 * non-focused session still refresh the session list and that session's
 * open-send list, but never touch the focused transcript.
 *
 * A `board_changed` touches the query cache only: the session's board list and
 * the board it names refetch where the board pane shows them. A
 * `board_comments_changed` refetches the comments of every board shown, in
 * every session — each discussion list and every discussion held — since the
 * same board may be shown in another session than the one it names. A
 * `board_deleted` refetches the session's board list alone.
 *
 * The repository-clone events are the one family naming no session at all: they
 * report a workspace-level job, so they are routed by repository rather than by
 * focus — refreshing the repository and PR lists, and leaving it to the live
 * store to decide (from the active clone intent) whether this browser is the one
 * that was waiting for it.
 */
export function applySessionEvent(
  event: SessionEvent,
  queryClient: QueryClient,
  activeThreadId: ThreadId | null,
  focusedSessionId: SessionId | null,
): void {
  const store = useLiveStore.getState();

  // The launch a `spawn_failed` ends, if this window started it and it was
  // still starting — read BEFORE `applyEvent` flips it to `failed`, which is
  // what makes this the first failure for it rather than a repeat.
  const endingSpawn =
    event.kind === 'spawn_failed'
      ? store.spawns.find(
          (spawn) =>
            spawn.sessionId === event.session_id &&
            spawn.status === 'spawning',
        )
      : undefined;

  // Session-scoped ephemeral signals (turn tracking, spawn registry,
  // permission) always go to the store; focus-dependent signals are handled
  // below under a guard.
  store.applyEvent(event);

  // Almost every event names the session it concerns; the repository-clone pair
  // does not (cloning is a workspace-level job with no session behind it), so
  // the field is read through a presence check rather than off the bare union.
  const eventSessionId = 'session_id' in event ? event.session_id : null;
  const isFocused =
    focusedSessionId !== null && eventSessionId === focusedSessionId;

  const refreshFocusedThreads = () => {
    if (focusedSessionId !== null) {
      invalidateSessionThreads(queryClient, focusedSessionId);
    }
  };

  switch (event.kind) {
    case 'send_dispatched':
      // A held (`queued`) send was promoted to `dispatched` and typed. Only
      // the send queue moved (no transcript change yet), so refetch the
      // session's open-send list to show the chip's queued→dispatched flip.
      invalidateSessionSends(queryClient, event.session_id);
      break;
    case 'turn_started':
    case 'turn_completed':
    case 'turn_interrupted':
      // The send queue moved (a send matched, or the turn that drains it
      // ended); refetch the session's open-send list regardless of focus so a
      // background session's send-activity strip is correct the moment it is
      // viewed.
      invalidateSessionSends(queryClient, event.session_id);
      // The turn also moved the session list's `turn`, which re-seeds every
      // session's running flag authoritatively (`useSeedRunningFromSessionList`).
      // A list the server assembled BEFORE this event, still in flight when it
      // lands, would undo it — bring back the spinner a `turn_completed` just
      // cleared (and never put it out), or clear the one a `turn_started` just
      // lit. That request is discarded here, at the event; the refetch that
      // replaces it is coalesced with the rest of the burst (a turn's end
      // brings a `transcript_updated` with it).
      invalidateSessionsCoalesced(queryClient);
      // A turn finishing on a thread the user is not currently viewing produced
      // something unseen, so bump THAT thread's unread — the navigator shows it
      // on the thread (and OR-aggregates it onto the collapsed session row).
      // Only on `turn_completed` (the Stop hook — the genuine "it finished"
      // signal); an interrupt is the user's own Escape/Ctrl-C, not a surprise
      // that needs flagging. "Not viewing" means a background session, or the
      // focused session but a thread other than the active one — so finishing
      // the very thread on screen never raises a badge.
      if (
        event.kind === 'turn_completed' &&
        event.thread_id !== null &&
        !(isFocused && activeThreadId === event.thread_id)
      ) {
        store.bumpUnread(event.thread_id);
      }
      // A turn starting, ending or being interrupted on a thread means a message
      // landed there, so it is that thread's latest activity — the navigator's
      // "most recently active sub-thread" mark moves to it without waiting for
      // the threads query to refetch. Deliberately NOT gated the way the unread
      // bump above is: the thread on screen is an ordinary answer to "where did
      // the last message land", unlike "what happened while you were away".
      if (event.thread_id !== null) {
        store.noteThreadActivity(event.thread_id);
      }
      // Refetch the thread the event names — unconditionally, not gated on
      // focus or `activeThreadId`. Under slow scheduling a `turn_started` WS
      // frame for a freshly-spawned session can arrive BEFORE `setFocusedSession`
      // + `setActiveThread` settle: with the previous gate the invalidate was
      // skipped, and the next refetch trigger became the next turn event seconds
      // later — by which point the user prompt, streamed reply, and tool_use
      // lines had all landed together on that one refetch; until then the
      // transcript stayed empty, instead of showing the user prompt as soon as
      // the turn started. Routing by `event.thread_id` (always carried by
      // `turn_started`; carried by turn completion/interruption when the turn
      // was thread-bound) targets exactly the thread the server says grew,
      // independent of client focus state — and invalidate on a not-yet-mounted
      // observer is a safe no-op, so a refetch only fires where one is needed.
      // An interrupt also appends the `[Request interrupted by user]` marker
      // line, so it refetches the same way a completed turn does.
      if (event.thread_id !== null) {
        invalidateThreadMessages(queryClient, event.thread_id);
      }
      // A session-wide turn end (`thread_id: null`, e.g. a turn that has no
      // bound thread) still needs the focused active thread to refetch — its
      // transcript may have grown via that session-level signal even though no
      // specific thread was named. Skip the duplicate when the event already
      // named the active thread above.
      if (
        isFocused &&
        activeThreadId !== null &&
        activeThreadId !== event.thread_id
      ) {
        invalidateThreadMessages(queryClient, activeThreadId);
      }
      // A branch send may have created a new thread; keep the tree fresh.
      if (isFocused) {
        refreshFocusedThreads();
      }
      break;
    case 'send_parked':
      // The server gave up delivering a composed message and put its row back
      // in the queue, held for an explicit release, so the open-send list
      // changed: refetch it (regardless of focus) so the chip that would
      // otherwise spin forever becomes the held row with its Send and Cancel
      // controls. The "why" is already in the store as a notice.
      invalidateSessionSends(queryClient, event.session_id);
      break;
    case 'external_input':
      // Direct-pane input lands on the focused session's active thread. The
      // marker is recorded only for the focused session so a background
      // session's typing never surfaces on the transcript the user is viewing.
      //
      // Deliberately NO unread bump, unlike `turn_completed` above. The wire
      // event carries no `thread_id`, so the only thread it can be attributed
      // to is the focused ACTIVE one — the thread on screen, read by
      // definition. That is the invariant the `turn_completed` guard enforces.
      //
      // The bump that used to be here was also unclearable: a badge is
      // suppressed while its thread is active (ThreadTree), and back when
      // `clearUnread` fired only on the activation edge (see WorkspaceScreen),
      // an already active thread never crossed that edge again. The count sat
      // unseen until the user switched away, then surfaced as a phantom. The
      // deactivation edge now clears such counts as a backstop, but the right
      // fix is not to create one: the user-visible record of the input is the
      // dismissible notice that `noteExternalInput` records below, already on
      // screen when the input arrives.
      if (isFocused && focusedSessionId !== null && activeThreadId !== null) {
        invalidateThreadMessages(queryClient, activeThreadId);
        store.noteExternalInput(focusedSessionId, activeThreadId, event.prompt);
      }
      break;
    case 'transcript_updated':
      // The continuous tail ingested new lines. Invalidate every affected
      // thread plus the focused active one; the only store write is each named
      // thread's latest-activity stamp (no unread bump — the tail is not the
      // "it finished" signal `turn_completed` is).
      //
      // New lines also move the session's last activity, which a closed
      // session's place in the list and the focus handoff on removal
      // (`nextFocusedSessionId`) follow, so refresh the list too — coalesced,
      // since a streaming session sends these in quick succession. An ingested
      // user line is what matches a dispatched send (terminal — it leaves the
      // open list), so the session's open-send list refetches here as well.
      invalidateSessionsCoalesced(queryClient);
      invalidateSessionSends(queryClient, event.session_id);
      for (const threadId of event.thread_ids) {
        invalidateThreadMessages(queryClient, threadId);
        // Lines were ingested on this exact thread, so it is where the newest
        // message landed — same reasoning as the turn events above.
        store.noteThreadActivity(threadId);
      }
      if (
        isFocused &&
        activeThreadId !== null &&
        !event.thread_ids.includes(activeThreadId)
      ) {
        invalidateThreadMessages(queryClient, activeThreadId);
      }
      if (isFocused) {
        refreshFocusedThreads();
      }
      break;
    case 'session_registered':
    case 'session_opened':
    case 'session_closed':
      // A session was spawned/bound, resumed, or closed. Refresh the session
      // list so its presence and open flag update — and with them its place in
      // the server's open-first order, since these are exactly the events that
      // move a session between the live group (opening order) and the closed
      // one (activity order). Refresh the focused session's threads too if it
      // is the one affected.
      invalidateSessions(queryClient);
      if (event.kind === 'session_closed') {
        // Closing cancels/strands nothing silently: refetch so the pending
        // strip reflects whatever the server did with the queue.
        invalidateSessionSends(queryClient, event.session_id);
      }
      if (isFocused) {
        refreshFocusedThreads();
      }
      break;
    case 'session_removed': {
      // A closed session was removed: its row and everything hanging off it are
      // gone server-side. So it does two things: drop the session's cached open
      // sends (a refetch would only 404) and refetch the session list, which
      // was listing it and must now lose it.
      //
      // Focus goes to the session {@link nextFocusedSessionId} picks, or to the
      // new-session screen when the removed one was the last. Read here, BEFORE
      // the invalidation below, which it would otherwise race.
      const nextFocus = isFocused
        ? (nextFocusedSessionId(queryClient, event.session_id) ??
          NEW_SESSION_FOCUS)
        : null;
      removeSessionSends(queryClient, event.session_id);
      invalidateSessions(queryClient);
      // A snackbar still offering to open it (a failed launch, now retried or
      // removed) would focus a session that is gone.
      useNotificationStore.getState().dismissSessionNotifications(
        event.session_id,
      );
      // A session the user is NOT looking at being removed changes nothing on
      // their screen but the card disappearing; moving focus there would yank
      // them out of what they are reading. Reconciling rather than navigating
      // leaves any overlay they opened in the meantime standing.
      if (nextFocus !== null) {
        useNavStore.getState().reconcileFocusedSession(nextFocus);
      }
      break;
    }
    case 'permission_requested':
    case 'question_asked':
      // Pure UI notice, already set by the store. A `question_asked`
      // (AskUserQuestion) clears via the same `permission_resolved` the
      // correlated tool_result emits.
      break;
    case 'permission_resolved':
      // The store cleared the card above, but the resolution also moved the
      // session's QUERYABLE live state: the open-sends envelope carries the
      // pending `permission` / `question`, and `useSendActivity` seeds the
      // cards from it. An envelope the server assembled BEFORE the resolution,
      // still in flight when this event lands, would bring the card back —
      // the same race the `subagent_*` cases below close, and closed the same
      // way: the refetch supersedes the in-flight request, and the response
      // that does land reflects the resolution. This refetch alone does not
      // close the race; see `isResolvedRequest` in the notices slice for the
      // other two guards.
      invalidateSessionSends(queryClient, event.session_id);
      break;
    case 'subagent_started':
    case 'subagent_finished':
      // The store recorded it above, but this also moved the session's
      // QUERYABLE live state: the open-sends envelope carries
      // `running_subagents`, and `useSendActivity` re-seeds the store from it
      // authoritatively — an empty list there clears whatever the store holds,
      // which is exactly what lets that envelope heal a reconnect.
      //
      // So an envelope the server computed BEFORE this event, still in flight
      // when the event lands, would wipe the subagent it just recorded and
      // leave the pane looking idle for the rest of the turn. Refetching here
      // closes that race from both ends: the in-flight request is superseded
      // (its stale result dropped rather than applied), and the response that
      // does land was computed after the server recorded the change.
      //
      // The session list carries the same `running_subagents` and re-seeds
      // every session from it the same way, so its in-flight request is
      // discarded for the same reason; the refetch is coalesced with the turn
      // and transcript events around it.
      invalidateSessionSends(queryClient, event.session_id);
      invalidateSessionsCoalesced(queryClient);
      break;
    case 'assistant_streaming':
      // The live preview is held in the store (appended above by
      // `store.applyEvent`) and read straight from there by the transcript
      // pane, so there is no query cache to invalidate. The persisted message
      // arrives later via the normal transcript sync (a `transcript_updated` /
      // turn-end refetch), which is what supersedes the preview.
      break;
    case 'preparation_progress':
      // How far a preparing session's clone has got. The store holds the latest
      // frame (above), which the session screen reads; nothing REST moved. The
      // row stays `preparing` until the launch starts, which
      // `preparation_finished` announces.
      break;
    case 'preparation_finished':
      // The clone landed and the session's launch started: its row reads
      // `spawning` now. The store dropped the clone's progress (above), so the
      // notice stops at once; the refetch brings the new status, which turns
      // the screen into a starting session's like any other.
      invalidateSessions(queryClient);
      break;
    case 'spawn_pane_ready':
      // The starting session's pane came up, which its row reports
      // (`pane_starting`) — that is what lets the workspace attach the embedded
      // terminal to a session that is still starting. The row is the only
      // carrier of the fact, so refetch the list; the event itself is a
      // one-shot nudge, never replayed, and a browser that missed it (a reload
      // mid-launch, a second tab) learns the same thing from its own fetch.
      invalidateSessions(queryClient);
      break;
    case 'agent_settings_confirmation_required':
      // A session started in a repository waits for the user to confirm its
      // branch's own agent settings. Its row carries the confirmation
      // (`agent_settings_confirmation`), which the session screen shows, so
      // refetch the list rather than keep a second copy of it from the event:
      // a browser that missed the event learns the same from its own fetch.
      invalidateSessions(queryClient);
      break;
    case 'spawn_failed':
      // A freshly-spawned session never bound. Its row is KEPT, marked
      // `failed`, so this event announces a state change rather than a
      // disappearance: refetch the session list (the row's status and its place
      // in the open/closed grouping both moved) and the session's open sends
      // (the prompts it never delivered, which its own screen now shows).
      //
      // Focus is deliberately left alone, whoever was watching: the user who
      // was on the failed session now sees its failure screen, and a user
      // elsewhere is told by a snackbar instead of being pulled away from what
      // they moved on to. For a launch this window started, that snackbar is
      // raised here, because only this seam knows the focus; it is skipped when
      // the user cancelled the launch or is looking at it.
      //
      // The store did the rest above (`store.applyEvent`): it flipped the
      // tracked spawn to `failed` (see `SpawnItem.status`) and raised the
      // snackbar for a spawn this client never tracked
      // (`reportUntrackedSpawnFailure`).
      if (endingSpawn !== undefined && !event.cancelled && !isFocused) {
        reportUnwatchedSpawnFailure(endingSpawn, event.reason);
      }
      invalidateSessionSends(queryClient, event.session_id);
      invalidateSessions(queryClient);
      break;
    case 'board_changed':
      // A board was written through Delta, by the agent or by a person
      // (`event.author`). Either way the cache revalidates it alike; a change
      // this page made already put its revision in the cache, so its event
      // refetches nothing. A person's revision is remembered first, so the
      // pane does not mark it as a change once it is drawn.
      if (event.author === 'person') {
        notePersonRevision(event.session_id, event.path, event.revision);
      }
      invalidateChangedSessionBoard(
        queryClient,
        event.session_id,
        event.path,
        event.revision,
      );
      break;
    case 'board_deleted':
      // A board file was deleted through Delta, by the agent or by a person.
      // The session's board list refetches, so a pane showing it drops the
      // board's tab and chooses another.
      invalidateDeletedSessionBoard(queryClient, event.session_id);
      break;
    case 'board_comments_changed':
      // A comment was written on the board, by the agent or by a person, or
      // a discussion was marked read, resolved or reopened. Why every board's
      // comments refetch: see `invalidateChangedBoardComments`.
      invalidateChangedBoardComments(queryClient);
      break;
    case 'repository_clone_completed':
    case 'repository_clone_failed':
      // A clone job reported. Refetch the repository list and both PR lenses
      // unconditionally — even for a failure, and even when this browser never
      // asked for the clone: `has_local_clone` is a fact about the filesystem,
      // and another tab (or another window) may have been the one to change it.
      invalidateRepositoriesAndPullRequests(queryClient);
      break;
  }
}
