import { useCallback, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  hasPendingSessionsRefetch,
  invalidateThreadMessages,
  useProvidersQuery,
  useSessionsQuery,
  useSessionThreadsQuery,
} from '@delta/api-client';
import type { AgentProvider, ProviderCapabilities } from '@delta/wire-gen';
import { Button, Icon, type IconProps } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { isStartingStatus } from '../../data/sessionStatus';
import { useSessionEvents } from '../../data/useSessionEvents';
import { useSeedRunningFromSessionList } from '../../data/useSeedRunningFromSessionList';
import {
  NEW_SESSION_FOCUS,
  isBoardOpen,
  isTerminalOpen,
  useNavStore,
} from '../../store/navStore';
import { useLiveStore } from '../../store/liveStore';
import { useNotificationStore } from '../../store/notificationStore';
import { useGarbageCollectSessionScopedStorage } from '../../store/sessionScopedStorage';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { RegionFrame } from '../../reporting/RegionFrame';
import { RegionNotice } from '../../reporting/RegionNotice';
import { BoardRegion } from '../board/BoardRegion';
import { CommsLogPane } from '../comms/CommsLogPane';
import { RAIL_WIDTH } from '../navigator/NavigatorRail';
import { NavigatorRegion } from '../navigator/NavigatorRegion';
import { repositoryName, sessionName } from '../navigator/sessionNames';
import { FailedSessionPane } from '../session-failure/FailedSessionPane';
import { SettingsRegion } from '../settings/SettingsRegion';
import type { PreparingSession } from '../transcript/PreparationNotice';
import { TranscriptPane } from '../transcript/TranscriptPane';
import { pickInitialFocus } from './pickInitialFocus';
import { TerminalPane, type TerminalPaneState } from '../terminal/TerminalPane';
import { TerminalResizeHandle } from '../terminal/TerminalResizeHandle';
import { BoardResizeHandle } from '../board/BoardResizeHandle';

/**
 * A terminal-screen glyph for the "Terminal" reopen button so it reads as a
 * terminal at a glance. Decorative — always `aria-hidden`, so the button's
 * accessible name stays its "Terminal" label.
 */
function TerminalIcon(props: IconProps) {
  return (
    <Icon {...props} name="terminal">
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="m7 11 2-2-2-2" />
      <path d="M11 13h4" />
    </Icon>
  );
}

/**
 * A two-way-arrows glyph for the "Comms" reopen button, so the frame log reads
 * as an exchange at a glance — the counterpart to {@link TerminalIcon} for a
 * provider whose window is its wire rather than a screen. Decorative: always
 * `aria-hidden`, so the button's accessible name stays its "Comms" label.
 */
function CommsIcon(props: IconProps) {
  return (
    <Icon {...props} name="comms">
      <path d="M4 8h13l-3-3" />
      <path d="M20 16H7l3 3" />
    </Icon>
  );
}

/**
 * A boxes-and-arrow glyph for the "Board" button, so it reads as a diagram at
 * a glance. Decorative: always `aria-hidden`, so the button's accessible name
 * stays its "Board" label.
 */
function BoardIcon(props: IconProps) {
  return (
    <Icon {...props} name="board">
      <rect width="8" height="6" x="3" y="3" rx="1" />
      <rect width="8" height="6" x="13" y="15" rx="1" />
      <path d="M7 9v6a2 2 0 0 0 2 2h4" />
    </Icon>
  );
}

/** The navigator column's width: Tailwind's `w-72`, which the shell sets. */
const NAVIGATOR_WIDTH = '18rem';

/** The narrowest the board column leaves the conversation on large screens. */
const MIN_CONVERSATION_WIDTH = '24rem';

/** The narrowest the board column is fitted down to before the conversation
 *  gives way as well. */
const MIN_FITTED_BOARD_WIDTH = '15rem';

/**
 * The board column's `max-width` on large screens: what the shell has left
 * after the navigator, the window column (`windowWidth` pixels, 0 while it is
 * closed) and {@link MIN_CONVERSATION_WIDTH}, but never below
 * {@link MIN_FITTED_BOARD_WIDTH}. A percentage of the shell, so the column
 * follows the window as it is resized without the store's `boardWidth` being
 * touched.
 */
function fittedBoardMaxWidth(windowWidth: number, navigatorWidth: string): string {
  return `max(${MIN_FITTED_BOARD_WIDTH}, calc(100% - ${navigatorWidth} - ${windowWidth}px - ${MIN_CONVERSATION_WIDTH}))`;
}

/** The right overlay a pane is shown in on small screens. */
const RIGHT_OVERLAY_CLASS =
  'absolute inset-y-0 right-0 z-20 w-[min(90vw,28rem)] shadow-xl';

/**
 * Tailwind class string for the right pane's reopen button. Lives next to the
 * matching collapsed-state class in `ThreadTimelineOverlay`
 * ({@link TIMELINE_TOGGLE_BUTTON_CLASS}) — the two buttons sit side-by-side
 * in the transcript pane's top region, so they must read as the same
 * control shape: same border, radius, padding, font, shadow, and hover.
 * Keeping the literal class chain spelled out here (rather than imported)
 * keeps each side reviewable on its own.
 */
const PANE_TOGGLE_BUTTON_CLASS =
  'inline-flex items-center gap-1.5 rounded-md border border-border-default bg-surface px-3 py-1.5 text-caption font-medium text-fg shadow-md transition-colors hover:bg-surface-elevated';

/**
 * The top-level session-centric workspace: navigator (session → thread tree) |
 * transcript | board | right pane (the board only while open; on small screens
 * the board and the right pane share one overlay). On load it lists every
 * session and focuses one; the composer drives the conversation (new session
 * on cold start, resume on a closed session), so the terminal is no longer
 * required to begin. A focused closed session renders read-only, and a focused
 * session whose launch never bound renders its failure instead of a transcript.
 *
 * The right pane is whichever window the focused session's provider actually
 * has, chosen from its capability profile: the embedded terminal for a provider
 * Delta launches as a terminal program, and the comms-log inspector — the
 * JSON-RPC frames Delta exchanges with it — for a headless one, which would
 * otherwise have no window into what its agent is doing at all.
 */
export function WorkspaceScreen() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  useSessionEvents();

  const sessionsQuery = useSessionsQuery(client);
  // The session list is cursor-paginated; flatten the loaded pages back into one
  // ordered list. The server decides the order — open sessions first, in the
  // order they were opened, then closed ones, most-recently-active first, with
  // the whole live group on page one — and pages arrive in that order, so
  // plain concatenation preserves it. No client-side sorting: `session_opened`
  // / `session_closed` invalidate the list and the server re-groups it.
  //
  // Because liveness is snapshotted per request, a session that flips state
  // partway through the page walk can land in the flattened list twice (it
  // closed after leading page 1) or not at all (it opened after page 1 went
  // out). Neither is corrected here: the very events that cause it are the ones
  // that invalidate the list, so the walk restarts and the flattened list is
  // consistent again within a refetch.
  const sessions = useMemo(
    () => sessionsQuery.data?.pages.flatMap((page) => page.sessions) ?? [],
    [sessionsQuery.data],
  );

  // Restore every listed session's running spinner from the list — not only
  // the open session's, which `/sends` re-seeds — so a reload (empty store) or
  // a reconnect (flags reset) does not leave a running session looking idle.
  useSeedRunningFromSessionList(
    sessions,
    sessionsQuery.dataUpdatedAt,
    sessionsQuery.fetchStatus === 'idle',
  );

  // Load the next page without cancelling a refetch already in flight. The
  // navigator only knows whether a *next page* is loading, so it asks for one
  // while an invalidation is re-walking the pages; TanStack's default
  // (`cancelRefetch: true`) would abort that walk after its first page and
  // append the new page to the stale ones, leaving pre-invalidation rows (a
  // closed session still marked open) on screen. Deferring to the refetch keeps
  // the consistency the comment above relies on; once it lands the navigator
  // re-renders and asks again. A failed page surfaces through the query state
  // (`isError`), so the returned promise needs no handler.
  // A coalesced refetch still waiting on its timer will re-walk the pages the
  // same way, so the navigator waits for it too.
  const { fetchNextPage } = sessionsQuery;
  const loadMoreSessions = useCallback(() => {
    if (hasPendingSessionsRefetch(queryClient)) {
      return;
    }
    void fetchNextPage({ cancelRefetch: false });
  }, [fetchNextPage, queryClient]);

  // Drop localStorage entries for sessions that no longer exist — preferences
  // keyed by session id (e.g. the timeline footer's expand/collapse) leak one
  // key per session as sessions are deleted (here, on another device, or by
  // direct DB edits). The GC runs once after every page of sessions arrives,
  // gated until the full list is loaded so a still-paginating cold start does
  // not falsely flag late-page sessions as orphans.
  //
  // This is the app-shell registration point: feature components must not
  // invoke the GC themselves; the session list lives here.
  const gcSessionIds = useMemo<readonly string[] | null>(
    () =>
      sessionsQuery.isSuccess && !sessionsQuery.hasNextPage
        ? sessions.map((item) => item.session.id)
        : null,
    [sessionsQuery.isSuccess, sessionsQuery.hasNextPage, sessions],
  );
  useGarbageCollectSessionScopedStorage(gcSessionIds);

  // A background refetch that fails leaves the last good list in `data` while
  // TanStack Query still flags the query `isError`. That list stays on screen
  // (see the error branch below), and the failure is reported once per episode
  // through the snackbar: the flag stays true across TanStack's own retries and
  // later failing refetches, so the effect fires on the transition into the
  // error state and not again until a refetch has succeeded and a new one
  // fails. The notice is transient on purpose — the list is still usable and
  // the query keeps retrying on its own.
  const showError = useNotificationStore((state) => state.showError);
  const refreshFailed =
    sessionsQuery.isError && sessionsQuery.data !== undefined;
  useEffect(() => {
    if (refreshFailed) {
      showError(
        'Could not refresh the session list',
        'Showing the last loaded sessions.',
      );
    }
  }, [refreshFailed, showError]);

  // Provider capability profiles (`GET /api/providers`), indexed by provider id
  // so a focused session's terminal surface can be resolved from its provider.
  // This is the same query the new-session selector uses for launch
  // availability; consuming it here reads the capability side of the response.
  const providersQuery = useProvidersQuery(client);
  const capabilitiesByProvider = useMemo(() => {
    const map = new Map<AgentProvider, ProviderCapabilities>();
    for (const entry of providersQuery.data?.providers ?? []) {
      map.set(entry.provider, entry.capabilities);
    }
    return map;
  }, [providersQuery.data]);

  const focusedSessionId = useNavStore((state) => state.focusedSessionId);
  const activeThreadId = useNavStore((state) => state.activeThreadId);
  // Both focus writes below are the workspace resolving focus against the
  // loaded session list, never a user navigation, so they use the reconciling
  // setter — it leaves any overlay the user opened in the meantime standing.
  const reconcileFocusedSession = useNavStore(
    (state) => state.reconcileFocusedSession,
  );
  const setActiveThread = useNavStore((state) => state.setActiveThread);
  const toggleTerminal = useNavStore((state) => state.toggleTerminal);
  const setTerminalOpen = useNavStore((state) => state.setTerminalOpen);
  const prunePaneChoices = useNavStore((state) => state.prunePaneChoices);
  const commsOpen = useNavStore((state) => state.commsOpen);
  const toggleComms = useNavStore((state) => state.toggleComms);
  const setCommsOpen = useNavStore((state) => state.setCommsOpen);
  const boardOpen = useNavStore(isBoardOpen);
  const setBoardOpen = useNavStore((state) => state.setBoardOpen);
  const terminalWidth = useNavStore((state) => state.terminalWidth);
  const boardWidth = useNavStore((state) => state.boardWidth);
  const clearUnread = useLiveStore((state) => state.clearUnread);
  const spawns = useLiveStore((state) => state.spawns);
  const markSpawnFocusHandedOver = useLiveStore(
    (state) => state.markSpawnFocusHandedOver,
  );

  const isLargeScreen = useMediaQuery('(min-width: 1024px)');
  const navigatorCollapsed = useNavStore((state) => state.navigatorCollapsed);
  // The focused session's terminal choice, or the layout's default for one
  // nobody has chosen for yet (see `isTerminalOpen`).
  const terminalOpen = useNavStore((state) =>
    isTerminalOpen(state, isLargeScreen),
  );

  // Forget the terminal and board choices of sessions that are gone, on the
  // same complete list the session-scoped storage GC sweeps against. Tracked
  // spawns count as listed: a just-accepted launch is focused before its row
  // reaches the loaded pages, and a choice made in that beat must survive the
  // refetch.
  useEffect(() => {
    if (gcSessionIds === null) {
      return;
    }
    prunePaneChoices([
      ...gcSessionIds,
      ...spawns.map((spawn) => spawn.sessionId),
    ]);
  }, [gcSessionIds, spawns, prunePaneChoices]);

  const isNewSessionFocus = focusedSessionId === NEW_SESSION_FOCUS;
  const focusedItem =
    focusedSessionId === null || isNewSessionFocus
      ? null
      : sessions.find((item) => item.session.id === focusedSessionId) ?? null;

  // The focused session's id for the thread query (null for new/none/unknown).
  const focusedRealSessionId = focusedItem?.session.id ?? null;
  // A focused session whose launch has not registered yet. It is listed (and
  // focused) from the moment its first send was accepted, so this is a state
  // the user now sees: the conversation is empty, the first prompt sits in the
  // send-activity strip, and the composer waits until the launch comes up. A
  // session still waiting for its repository's clone (`preparing`) is
  // starting too; its screen also says how far the clone has got.
  const focusedSpawning =
    focusedItem !== null && isStartingStatus(focusedItem.session.status);
  const focusedPreparing: PreparingSession | null =
    focusedItem?.session.status === 'preparing'
      ? { repository: focusedItem.session.repository_display_name }
      : null;
  // What a focused starting session waits for the user to confirm before its
  // agent starts: its branch's own agent settings, after Delta cloned the
  // repository it was started in. Shown wherever the starting screen is.
  const focusedAgentSettingsConfirmation = focusedSpawning
    ? (focusedItem?.agent_settings_confirmation ?? null)
    : null;
  // A focused session whose launch ended without ever binding. Its row is kept,
  // so it is an ordinary thing to focus — and it has no conversation, so it
  // renders its own screen (the failure, what was never sent, and what to do
  // about it) in the transcript's place.
  const focusedFailed = focusedItem?.session.status === 'failed';
  const threadsQuery = useSessionThreadsQuery(client, focusedRealSessionId);
  const threads = useMemo(
    () => threadsQuery.data?.threads ?? [],
    [threadsQuery.data],
  );

  // Focus a spawned session the moment the server accepts its first send. The
  // `POST /api/sends` response named the new session's real id, and the server
  // wrote its row — listed as `spawning` — before launching anything, so there
  // is nothing left to wait for: switch to it while the launch comes up, rather
  // than parking the user on the new-session screen for the second or more it
  // takes the first hook to arrive.
  //
  // Deliberately NOT gated on that id being present in the loaded session list:
  // the refetch `useSubmitSend` fires is still in flight, and the
  // reconciliation below is taught to leave a tracked spawn's focus alone until
  // the row lands.
  //
  // ONE-SHOT per spawn, recorded on the entry itself (`focusHandedOver`) and
  // consumed as focus moves. "The new-session screen is focused" is the test
  // for "the user has not navigated away since the send", and that is true
  // again every time they come BACK to that screen — so a standing condition
  // would take focus a second time and make the New session button look dead
  // for as long as the launch stayed `spawning` (up to the server's spawn
  // deadline for one stuck on an interactive first-run prompt).
  //
  // A spawn whose POST landed while the user was elsewhere never reaches this
  // effect as a candidate at all: `useSubmitSend` records it already handed
  // over (it holds the reasoning). This effect therefore only ever hands over
  // spawns registered from this very screen — and the guard below stays a pure
  // gate (it mutates nothing), so a hand-over is never spent by a render that
  // merely caught focus mid-move.
  //
  // The entry is released by `session_registered` (see `spawnsSlice`), not
  // here; a `spawn_failed` leaves it behind as the launch configuration its
  // session's Retry reads, so a `failed` spawn is not a hand-over candidate at
  // all — the user stays where they are and the failed session is there to
  // open.
  useEffect(() => {
    const awaitingHandOver = spawns.filter(
      (spawn) => spawn.status === 'spawning' && !spawn.focusHandedOver,
    );
    if (awaitingHandOver.length === 0 || !isNewSessionFocus) {
      return;
    }
    // Several can be waiting at once only when two POSTs sent from this screen
    // resolve into the same commit. The newest is the session the user is
    // taken to; the older ones had their moment here too and are marked with
    // it, so none of them reclaims focus the next time this screen is opened.
    const target = awaitingHandOver[awaitingHandOver.length - 1];
    for (const spawn of awaitingHandOver) {
      markSpawnFocusHandedOver(spawn.sessionId);
    }
    reconcileFocusedSession(target.sessionId);
  }, [
    spawns,
    isNewSessionFocus,
    markSpawnFocusHandedOver,
    reconcileFocusedSession,
  ]);

  // Resolve focus once the session list loads.
  useEffect(() => {
    if (!sessionsQuery.isSuccess) {
      return;
    }
    if (isNewSessionFocus) {
      // The new-session screen keeps focus until a spawn takes it (handled
      // above) or the user navigates away; the cold-start reconciliation below
      // must not stomp it.
      return;
    }
    if (spawns.some((spawn) => spawn.sessionId === focusedSessionId)) {
      // A just-spawned session, focused the instant its send was accepted. Its
      // row exists server-side but has not reached the loaded pages yet (the
      // refetch is in flight), so "absent from the list" here means "too early",
      // not "gone" — reconciling would bounce focus to some other session for
      // the split second before the row arrives. The tracked entry is dropped
      // by `session_registered`, and by then the row is listed. A spawn that
      // fails keeps its row and its entry, so this guard holds until the user
      // retries or removes it.
      return;
    }
    const stillExists =
      focusedSessionId !== null &&
      sessions.some((item) => item.session.id === focusedSessionId);
    if (!stillExists) {
      // A persisted focus (`focusedSessionId !== null`) that is absent from the
      // loaded pages is ambiguous while more pages remain: the session may live
      // on a not-yet-loaded page rather than being truly gone. Defer
      // reconciliation in that case so a reload does not spuriously refocus the
      // top of page 1 while later pages are still streaming in; once all pages
      // are loaded (`!hasNextPage`), a missing id genuinely no longer exists.
      //
      // Cold start (`focusedSessionId === null`) is never ambiguous: every
      // open session rides on page 1, and with none open the candidate is
      // page 1's top, so pick it immediately rather than waiting for the whole
      // list to load.
      if (focusedSessionId !== null && sessionsQuery.hasNextPage) {
        return;
      }
      // Equally ambiguous while the list itself is being refreshed: the pages
      // in hand are the PREVIOUS answer, and the session that just registered
      // (which invalidated the list, and is very likely the focused one) is in
      // the response still on the wire. Reconciling off the stale pages would
      // bounce focus onto some other session in the instant before the row it
      // is waiting for arrives — and nothing would bounce it back.
      // A coalesced refetch still waiting on its timer is the same case: a
      // turn or transcript event that followed the registration discarded the
      // refetch in flight (see `invalidateSessionsCoalesced`), and the one that
      // will list the row has not started yet.
      if (
        focusedSessionId !== null &&
        (sessionsQuery.isFetching || hasPendingSessionsRefetch(queryClient))
      ) {
        return;
      }
      reconcileFocusedSession(pickInitialFocus(sessions));
    }
  }, [
    sessionsQuery.isSuccess,
    sessionsQuery.hasNextPage,
    sessionsQuery.isFetching,
    sessions,
    spawns,
    focusedSessionId,
    isNewSessionFocus,
    reconcileFocusedSession,
    queryClient,
  ]);

  // Reconcile the active thread against the focused session's threads. Default
  // to the session's main when none is set; fall back to main when a persisted
  // active thread, or one the session switch shortcut or a rail tile restored
  // (see `lastThreadBySession` in `navStore`), does not belong to this session.
  // Skip while the threads query is in flight so a freshly-branched child (not
  // yet refetched) is not reverted, and a restored thread is not replaced
  // while the session's threads are still loading. Only threads of the focused
  // session itself are judged against: threads still held for another session
  // (the one just left) say nothing about whether this one has the thread.
  useEffect(() => {
    if (!focusedItem || threadsQuery.isFetching) {
      return;
    }
    const main = focusedItem.main_thread_id;
    if (activeThreadId === null) {
      setActiveThread(main);
      return;
    }
    const focusedId = focusedItem.session.id;
    if (
      threads.length > 0 &&
      threads.every((thread) => thread.session_id === focusedId) &&
      !threads.some((thread) => thread.id === activeThreadId)
    ) {
      setActiveThread(main);
    }
  }, [
    focusedItem,
    threads,
    threadsQuery.isFetching,
    activeThreadId,
    setActiveThread,
  ]);

  // Clear the unread badge on BOTH edges of a thread being active. Unread is
  // thread-keyed, so activating a thread clears exactly its badge; the
  // collapsed session row's OR-aggregated dot clears once its last unread
  // thread is viewed. Focusing a session activates its main thread (see
  // NavigatorPane), which clears main's unread through this same path.
  //
  // The cleanup — the DEACTIVATION edge — backstops the event-router guards:
  // leaving a thread must never *reveal* a count for something that happened
  // while it was on screen. The router (`applySessionEvent`) already refuses to
  // bump the focused active thread, but it decides that from client focus state
  // that can lag the screen: `activeThreadId` is null across a session switch
  // (see `focusChange` in `navStore`) and on the new-session screen, and the
  // active-thread reconciliation above is deliberately skipped while
  // `threadsQuery.isFetching`. Clearing on the way out closes all of those
  // windows at once — whatever landed on the thread while it was displayed goes
  // with it. The cost is that a bump landing in the sub-frame gap between the
  // active-thread switch and this cleanup is wiped too: a badge missed for a
  // turn the user just watched finish, which beats a phantom count that never
  // goes away.
  useEffect(() => {
    if (activeThreadId === null) {
      return;
    }
    clearUnread(activeThreadId);
    return () => clearUnread(activeThreadId);
  }, [activeThreadId, clearUnread]);

  // Refetch the bound thread's messages on every active-thread transition.
  // The session-event router (`applySessionEvent`) invalidates the messages
  // cache only for queries that have already been observed; turn lifecycle
  // and transcript-update events that arrive BEFORE the TranscriptPane mounts
  // for a freshly-spawned session are therefore no-ops on the not-yet-existing
  // cache entry. Without a binding-side flush the first mount's fetch is the
  // ONLY chance to capture pre-bind growth, which under slow scheduling can
  // race the backend's user-line write: the fetch returns empty, no
  // subsequent event re-invalidates that key (the user-line `transcript_updated`
  // already fired), and the messages stay at 0 until the next persisted line
  // 3 s later — at which point everything lands at once. Invalidating on bind
  // starts a fresh fetch — discarding the mount's initial one if it is still in
  // flight (see `invalidateThreadMessages`) — so any DB state that caught up in
  // the interim is picked up immediately.
  //
  // `focusedSpawning` is a dependency for the same reason, one step earlier in
  // the session's life: the pane is now bound while the session is still
  // STARTING, so its first fetch necessarily predates every line of the
  // conversation, and the events that would re-invalidate it can land before
  // the transcript is written (the first hook's `session_registered` is the
  // whole of what the client hears until the turn ends). Flushing again when
  // the session leaves `spawning` gives that empty first answer a second
  // reading, taken once the launch is genuinely up.
  useEffect(() => {
    if (activeThreadId !== null) {
      invalidateThreadMessages(queryClient, activeThreadId);
    }
  }, [activeThreadId, focusedSpawning, queryClient]);

  const activeThread =
    threads.find((thread) => thread.id === activeThreadId) ?? null;

  if (sessionsQuery.isPending) {
    return (
      <div className="flex h-full items-center justify-center text-secondary text-fg-subtle">
        Loading sessions…
      </div>
    );
  }

  // Only when there is nothing to show: a failed background refetch keeps the
  // cached list (and everything mounted below it, such as the terminal
  // column) on screen instead of tearing the workspace down.
  if (sessionsQuery.isError && sessionsQuery.data === undefined) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-secondary text-fg-muted">
        <p>Could not load sessions.</p>
        <p className="text-caption text-fg-subtle">
          Make sure the Delta server is running, then reload.
        </p>
        <Button size="sm" variant="secondary" onClick={() => sessionsQuery.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  const focusedOpen = focusedItem?.open ?? false;
  // The focused session's launch has a pane up that nothing has bound yet: it
  // can be attached to, and doing so is the only way to answer a prompt the
  // launch stopped on. Read off the row rather than off a live event, so a
  // browser that reloaded mid-launch (or a second tab opened after the pane
  // came up) offers the terminal just the same.
  const focusedPaneStarting = focusedItem?.pane_starting ?? false;
  // The focused session is open on a pane re-adopted after a restart whose
  // agent's hooks no longer reach this server (see `TranscriptPane`).
  const focusedHooksUnreachable = focusedItem?.hooks_unreachable ?? false;
  // Why Delta closed the focused session on its own, if it did (see
  // `TranscriptPane`).
  const focusedClosedReason = focusedItem?.session.closed_reason ?? null;
  // The same session in the beat before its row reaches the loaded pages: it
  // was focused off the tracked spawn alone, so there is nothing to render yet
  // — but it is arriving, not gone.
  const focusedAwaitingSpawn =
    focusedItem === null
      ? spawns.find((spawn) => spawn.sessionId === focusedSessionId)
      : undefined;
  const focusedAwaitingItsRow = focusedAwaitingSpawn !== undefined;

  // Whether the focused session's provider offers an attachable terminal, read
  // from its capability profile — never from `provider === 'claude'`. A provider
  // with no terminal (Codex's headless app-server) hides the terminal toggle and
  // pane entirely, and — because the pane is what opens the `/pty` bridge — must
  // never mount it in the first place.
  //
  // The providers-loading window is the subtle case. Failing OPEN to `true` while
  // the query is still in flight would briefly mount the pane for the focused
  // session and open its `/pty` bridge before the capability is known: with the
  // terminal open for a focused Codex session on reload (the large-layout
  // default for a session nobody has chosen for), that fires a PTY websocket
  // the backend rejects with a "session is not open" warning. So while the profile is unresolved we
  // WITHHOLD the terminal rather than fail open; a real terminal provider
  // (Claude) attaches the instant the query resolves, and the `/pty` behaviour it
  // then drives is byte-identical to before. Fail open only in the two cases
  // where there is genuinely nothing to wait for: the new-session screen (no
  // focused session), and a query that has SUCCEEDED but does not list the
  // focused provider (an unrecognised provider — keep the historical default).
  // In the beat before a just-launched session's row arrives, the provider is
  // the one its launch asked for: without it the terminal (open by default on
  // the large layout) would flash up beside a Codex launch and vanish once the
  // row reported that provider has none.
  const focusedProvider =
    focusedItem?.session.provider ?? focusedAwaitingSpawn?.provider ?? null;
  const focusedCapabilities =
    focusedProvider === null
      ? undefined
      : capabilitiesByProvider.get(focusedProvider);
  const focusedHasTerminal =
    focusedProvider === null
      ? true
      : focusedCapabilities !== undefined
        ? focusedCapabilities.has_terminal
        : providersQuery.isSuccess;

  // Whether the focused session's provider offers the comms log instead — the
  // right-pane window a headless provider has in place of a terminal, read from
  // the same capability profile (never from `provider === 'codex'`).
  //
  // The unresolved case fails CLOSED here, unconditionally: unlike the terminal
  // there is no historical default to preserve, so a capability nobody has
  // confirmed means no pane. That covers both the loading window and a provider
  // the query does not list — a browser must never open a `/comms` socket for a
  // session whose provider may not have one.
  const focusedHasCommsLog = focusedCapabilities?.has_comms_log ?? false;

  // Which window this session gets. At most one: the two capabilities are
  // complementary (a provider Delta drives as a terminal program has no frame
  // log, and vice versa), and the terminal keeps precedence so a provider that
  // somehow reported both behaves exactly as it does today.
  //
  // The board, when the user opened it for the focused session, is shown on
  // its own open state. On large screens it is a column of its own beside the
  // window, so both can be up at once. On small screens there is room for one
  // overlay: the board covers whichever window is there, whose own open state
  // is left as it was, so closing the board brings it back. Only a listed
  // session has boards: the new-session screen has no working directory to
  // read.
  const showBoardPane = boardOpen && focusedRealSessionId !== null;
  const boardCoversWindow = showBoardPane && !isLargeScreen;
  const terminalWanted = terminalOpen && focusedHasTerminal;
  const showTerminalPane = terminalWanted && !boardCoversWindow;
  const showCommsPane =
    commsOpen && !focusedHasTerminal && focusedHasCommsLog && !boardCoversWindow;
  const showWindowPane = showTerminalPane || showCommsPane;
  // And which reopen buttons. Each is its pane's condition with the open flag
  // flipped — the button is what you press while that pane is closed — so the
  // same "at most one, terminal first" split decides the terminal and the
  // comms log. The board's sits beside them; on small screens, while the
  // board covers the window, closing it is the way back to the others.
  const showTerminalToggle =
    !terminalOpen && focusedHasTerminal && !boardCoversWindow;
  const showCommsToggle =
    !commsOpen && !focusedHasTerminal && focusedHasCommsLog && !boardCoversWindow;
  const showBoardToggle = !showBoardPane && focusedRealSessionId !== null;

  // How far the focused session's pane has got (see `TerminalPaneState`), which
  // is wider than `focusedOpen`: a spawn's pane can be typed into before
  // anything binds it.
  //
  // Ordered by how far the launch got, so each branch is reached in exactly one
  // state: a bound session is open; a failed one has no pane left; a `spawning`
  // one has a pane only once the server has said so; and anything else with no
  // live pane is a closed session.
  //
  // A session focused before its row arrives is on its way up, so it is
  // `preparing` too, not `closed`: its pane says it is starting rather than
  // asking the user to start the session they just started.
  const terminalPaneState: TerminalPaneState = focusedOpen
    ? 'open'
    : focusedFailed
      ? 'failed'
      : focusedSpawning
        ? focusedPaneStarting
          ? 'starting'
          : 'preparing'
        : focusedAwaitingItsRow
          ? 'preparing'
          : 'closed';

  // Fence the embedded terminal in a region frame: its attach runs in an
  // effect that can throw (e.g. an xterm addon failing to load), and without a
  // frame that exception would unmount the whole app. Isolating it here keeps
  // the conversation usable and shows a recoverable fallback in the pane. The
  // focused id is the reset key, so switching sessions retries the attach.
  const terminal = (
    <RegionFrame
      name="region.terminal"
      resetKey={focusedRealSessionId}
      loading={null}
      crashed={(crash) => (
        <RegionNotice
          part="The terminal"
          className="border-l border-border-default"
          crash={crash}
          onClose={() => setTerminalOpen(false)}
        />
      )}
    >
      <TerminalPane
        sessionId={focusedRealSessionId}
        paneState={terminalPaneState}
        hasTerminal={focusedHasTerminal}
        hidden={!terminalWanted}
        covered={terminalWanted && boardCoversWindow}
      />
    </RegionFrame>
  );

  const commsLog = (
    <RegionFrame
      name="region.comms"
      resetKey={focusedRealSessionId}
      loading={null}
      crashed={(crash) => (
        <RegionNotice
          part="The comms log"
          className="border-l border-border-default"
          crash={crash}
          onClose={() => setCommsOpen(false)}
        />
      )}
    >
      <CommsLogPane sessionId={focusedRealSessionId} attachable={focusedOpen} />
    </RegionFrame>
  );

  // The right pane's reopen buttons ride at the right end of the transcript
  // pane's top region (next to the collapsed timeline toggle) so the controls
  // share one row and the timeline card can grow downward without overlapping
  // anything. `null` while there is nothing to open: the transcript pane drops
  // the slot entirely and the top region centers on whatever is left (timeline
  // toggle alone, or nothing at all on the new-session screen). The terminal
  // and comms buttons share one place, their conditions being mutually
  // exclusive; the board's follows it.
  const windowToggleButton = showTerminalToggle ? (
    <button
      type="button"
      onClick={() => toggleTerminal(isLargeScreen)}
      data-testid="terminal-toggle"
      className={PANE_TOGGLE_BUTTON_CLASS}
    >
      <TerminalIcon size={14} />
      Terminal
    </button>
  ) : showCommsToggle ? (
    <button
      type="button"
      onClick={toggleComms}
      data-testid="comms-toggle"
      className={PANE_TOGGLE_BUTTON_CLASS}
    >
      <CommsIcon size={14} />
      Comms
    </button>
  ) : null;
  const boardToggleButton = showBoardToggle ? (
    <button
      type="button"
      onClick={() => setBoardOpen(true)}
      data-testid="board-toggle"
      className={PANE_TOGGLE_BUTTON_CLASS}
    >
      <BoardIcon size={14} />
      Board
    </button>
  ) : null;
  const paneToggleButton =
    windowToggleButton === null && boardToggleButton === null ? null : (
      <>
        {windowToggleButton}
        {boardToggleButton}
      </>
    );

  // The session list names the focused session; the rail has room for a letter.
  const sessionLabel =
    navigatorCollapsed && focusedItem
      ? { name: sessionName(focusedItem), repository: repositoryName(focusedItem) }
      : null;

  return (
    // `overflow-clip`, not `overflow-hidden`: hidden still makes this box a
    // scroll container, so any ancestor-walking scroll (scrollIntoView from a
    // timeline jump, a focus) can shift the entire shell whenever some
    // descendant leaks scrollable overflow past its pane — the app then sits
    // half off-screen with no scrollbar to bring it back. clip removes the
    // scroll box outright: the shell cannot be scrolled by anything.
    <div data-testid="workspace-shell" className="relative flex h-full overflow-clip">
      {/* Left: navigator (session → thread tree), NAVIGATOR_WIDTH wide,
          or collapsed to a rail RAIL_WIDTH wide */}
      <NavigatorRegion
        sessions={sessions}
        hasMoreSessions={sessionsQuery.hasNextPage}
        isLoadingMoreSessions={sessionsQuery.isFetchingNextPage}
        onLoadMoreSessions={loadMoreSessions}
      />

      {/* Center: transcript, or the cold-start / new-session composer state */}
      <div className="min-w-0 flex-1">
        <RegionFrame
          name="region.conversation"
          resetKey={`${focusedSessionId}/${activeThreadId}`}
          loading={null}
          crashed={(crash) => (
            <div className="relative h-full">
              <RegionNotice part="The conversation" crash={crash} />
              {/* Where the transcript pane has them: the other panes can still
                  be opened. */}
              <div className="absolute right-overlay-inset top-overlay-inset flex items-start gap-2">
                {paneToggleButton}
              </div>
            </div>
          )}
        >
          {isNewSessionFocus ? (
            <TranscriptPane
              threads={[]}
              activeThread={null}
              newSession
              readOnly={false}
              // On the very first run there is no session to fall back to, so the
              // directory picker is mandatory (non-dismissable) — the user must
              // choose a directory before reaching the new-session screen.
              workdirMandatory={sessions.length === 0}
              paneToggleButton={paneToggleButton}
            />
          ) : focusedFailed && focusedItem ? (
            <FailedSessionPane item={focusedItem} />
          ) : activeThread ? (
            <TranscriptPane
              threads={threads}
              activeThread={activeThread}
              readOnly={!focusedOpen}
              sessionLabel={sessionLabel}
              spawning={focusedSpawning}
              preparing={focusedPreparing}
              agentSettingsConfirmation={focusedAgentSettingsConfirmation}
              paneToggleButton={paneToggleButton}
              // The raw capability, NOT `focusedHasTerminal`: that flag folds in a
              // fail-closed rule that exists only to keep the pane (and its `/pty`
              // socket) from mounting on an unresolved profile. The permission
              // notice opens no socket and has its own default for an unknown
              // capability, so it gets the unmassaged tri-state — `undefined`
              // while the providers query is unresolved, if it failed, or if it
              // does not list this session's provider.
              providerHasTerminal={focusedCapabilities?.has_terminal}
              // Likewise raw: the notice hides its session-scoped button unless
              // the capability is known to be present, so `undefined` is a
              // meaningful third state here and must not be flattened on the way
              // down.
              providerHasAllowForSession={
                focusedCapabilities?.has_allow_for_session
              }
              hooksUnreachable={focusedHooksUnreachable}
              closedReason={focusedClosedReason}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-secondary text-fg-subtle">
              {/* Saying "select a session" while a just-accepted spawn is on its
                  way in would read as if the user's click had gone nowhere. */}
              {focusedAwaitingItsRow
                ? 'Starting the session…'
                : 'Select a session to view its conversation.'}
            </div>
          )}
        </RegionFrame>
      </div>

      {/* The board. On large screens a column of its own between the
          conversation and the window. Its `max-width` fits the stored
          `boardWidth` to the window without writing it back, so the board
          gives way before the conversation and the terminal (see
          `fittedBoardMaxWidth`); `shrink` and `min-w-0` let it go narrower
          still rather than push anything off screen. On small screens it is
          the right overlay, covering the window (see `boardCoversWindow`). */}
      {showBoardPane && focusedRealSessionId !== null && (
        <div
          data-testid="board-column"
          className={
            isLargeScreen ? 'relative z-20 min-w-0 shrink' : RIGHT_OVERLAY_CLASS
          }
          style={
            isLargeScreen
              ? {
                  width: boardWidth,
                  maxWidth: fittedBoardMaxWidth(
                    showWindowPane ? terminalWidth : 0,
                    navigatorCollapsed ? RAIL_WIDTH : NAVIGATOR_WIDTH,
                  ),
                }
              : undefined
          }
        >
          {isLargeScreen && <BoardResizeHandle />}
          <BoardRegion sessionId={focusedRealSessionId} />
        </div>
      )}

      {/* Right: the focused session's window — the terminal for a provider with
          an attachable pane, or the comms log for a headless one. Each is shown
          on its own capability AND its own open state, so the terminal's
          large-layout default never shows a terminal for a terminal-less
          provider. On large screens it is the rightmost column, beside the
          board; on small screens an overlay the board covers while it is open.

          The terminal pane stays MOUNTED even when it is not shown — the
          column is hidden (`display: none`) rather than unmounted when the
          focused session's terminal is closed or it has none, and the terminal
          is hidden beside the comms log, and covered — still attached — under
          the board on small screens. The open state is per session, and the
          pane holds the other bound sessions' `/pty` bridges: unmounting it on
          a focus switch through such a session would drop them all, and the
          way back would rebuild each xterm and run the server's pre-attach
          input wipe on it. A hidden pane attaches nothing for the focused
          session (so a terminal-less provider still never fires `/pty`) and
          drops a starting session's entry as soon as it is off screen. */}
      <div
        data-testid="window-column"
        className={
          isLargeScreen
            ? `relative z-20 shrink-0${showWindowPane ? '' : ' hidden'}`
            : `${RIGHT_OVERLAY_CLASS}${showWindowPane ? '' : ' hidden'}`
        }
        style={isLargeScreen ? { width: terminalWidth } : undefined}
      >
        {isLargeScreen && showWindowPane && <TerminalResizeHandle />}
        {/* `contents` leaves no box of its own, so the shown terminal lays out
            exactly as a direct child of the column. */}
        <div className={showTerminalPane ? 'contents' : 'hidden'}>
          {terminal}
        </div>
        {showCommsPane && commsLog}
      </div>

      {/* Settings is a modal overlay layered over the workspace rather than a
          full-pane mode: it self-gates on `settingsOpen` (renders nothing when
          closed) and leaves the center conversation pane in place beneath it. */}
      <SettingsRegion />
    </div>
  );
}
