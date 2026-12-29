import { memo, useMemo, useState, type CSSProperties, type Ref } from 'react';
import { displayBranch, pullRequestUrl, type ThreadId } from '@delta/model';
import type { SessionListItem } from '@delta/wire-gen';
import {
  ApiError,
  useCloseSessionMutation,
  useDeleteSessionMutation,
  useListedSessionThreads,
} from '@delta/api-client';
import { Badge, Menu, Spinner, StatusDot, cn } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { isStartingStatus } from '../../data/sessionStatus';
import { PROVIDER_METADATA } from '../../providers';
import {
  DEFAULT_OPEN_CWD_HANDLER_LABEL,
  useOpenCwd,
} from '../open-cwd/useOpenCwd';
import { noticeOf, threadIsRunning, useLiveStore } from '../../store/liveStore';
import { useNavStore } from '../../store/navStore';
import { useNotificationStore } from '../../store/notificationStore';
import { cloneSentences } from '../settings/storage/cloneRemovalText';
import { ThreadTree } from './ThreadTree';

export interface SessionNodeProps {
  item: SessionListItem;
  isFocused: boolean;
  /**
   * Ref to the row's `<li>`, used by the virtualizer's `measureElement` to read
   * the card's real height (it varies: the focused card expands its thread
   * tree). Omitted when the list is rendered without windowing.
   */
  rowRef?: Ref<HTMLLIElement>;
  /**
   * Virtual-row index, mirrored onto `data-index` so the virtualizer can map a
   * measured element back to its row. Paired with {@link rowRef}.
   */
  index?: number;
  /**
   * The virtual row's absolute vertical offset within the list, in pixels. The
   * virtualizer positions each row with `transform: translateY(<start>px)`.
   * Passing the raw number rather than a prebuilt style object lets this
   * component build and memoize the style itself: a scroll commit recomputes the
   * visible window but not a mounted row's own offset, so the memoized style
   * keeps a stable identity across scrolls and lets {@link memo} skip re-rendering
   * rows that did not move. Omitted when the list is rendered without windowing
   * (the row then sits in normal document flow).
   */
  start?: number;
}

/** A short, readable stand-in for a session that has no title yet. */
function sessionLabel(item: SessionListItem): string {
  if (item.session.title) {
    return item.session.title;
  }
  // Show a short slice of the id so distinct sessions remain distinguishable.
  return `session ${item.session.id.slice(0, 8)}`;
}

/**
 * The basename (last path segment) of `path`, or `''` when there is no usable
 * basename (an empty string or `/`). Trailing slashes are stripped first so
 * `/a/b/` resolves to `b`, mirroring `basename` in POSIX shells.
 */
function basename(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const slash = trimmed.lastIndexOf('/');
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/**
 * The kebab trigger's resting text color per provider — the session card's
 * provider marker (see the comment at the {@link Menu} call site). The
 * `satisfies` clause keeps the map exhaustive: a new wire provider fails to
 * typecheck here until it gets a hue, instead of silently rendering the
 * default subtle gray.
 */
const PROVIDER_TRIGGER_TINT = {
  claude: 'text-provider-claude',
  codex: 'text-provider-codex',
} as const satisfies Record<keyof typeof PROVIDER_METADATA, string>;

/**
 * The snackbar line for a `Remove` that the server refused.
 *
 * Both refusals mean the same thing to the user — the card was stale and the
 * session is live again — so each names the state the session is in and the way
 * out of it, rather than the code that carried it. Anything else (an unexpected
 * failure, a dropped request) forwards the message it came with, so the user is
 * never left with a click that produced nothing.
 */
function removalRefusalDetail(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'session_open':
        return 'It is open again. Close it first, then remove it.';
      case 'session_spawning':
        return 'It is starting again. It can be removed once it is closed.';
    }
  }
  return error instanceof Error ? error.message : 'The request failed.';
}

/**
 * One top-level navigator node: a session, rendered as a card. The card holds a
 * header row — the focus button (a two-line block: line 1 is the open/closed
 * indicator plus the session's *launch-time* local git branch (the primary
 * identifier, right-truncated with the full name on hover; falls back to the
 * session label when the launch directory was not in a git repo); line 2 shows
 * the launch-time repository identity on the left (preferring the backend's
 * short `repository_display_name` label, e.g. `org/repo`, and falling back to
 * the cwd basename — both paths RTL-truncate ("left-end truncate") so a long
 * `org/repo` keeps its repo name and a long local path keeps its meaningful
 * tail; omitted entirely when both yield no name)) plus, in line 2's right-hand
 * slot, the pull request the session was opened from (`#<number>`, linking to
 * GitHub in a new tab; omitted for a session not started from the PR tab) and
 * the kebab actions menu in a fixed-width slot at the right end — its dots
 * tinted in the session's provider hue, doubling as the card's provider marker.
 * The menu always offers `Copy session ID` (useful even for a closed session —
 * copying its id, e.g. to feed `claude --resume`, does not require the session
 * to be running) and additionally exposes exactly one of two destructive items:
 * `Close` while there is something to close — an open session, or one that is
 * still starting, where closing cancels its launch, the only way out of a launch
 * that has wedged — and otherwise `Remove`, which takes a closed session off the
 * list for good (its rows go, and so do the worktree and `delta-<id>` branch
 * Delta created for it, and Delta's own clone it worked from once no session
 * uses it, when they hold no work; anything holding work and the agent's own
 * files stay). The focused card is lifted with an indigo border,
 * tint, and ring.
 *
 * Every session that has branched into sub-threads shows its {@link ThreadTree}
 * expanded by default — focused or not — so the whole visible list reads as a
 * navigable session → thread tree. The tree comes with the row's list item
 * (`SessionListItem.threads`), so a row draws it at its full height on first
 * render and never requests it; the focused session's workspace keeps the tree
 * current through the shared per-session cache entry. Clicking a sub-thread in
 * a non-focused session focuses that session and activates the thread,
 * switching the center pane to it.
 *
 * Wrapped in {@link memo}: the windowed list re-renders on every scroll tick,
 * so each row must skip re-rendering unless its own inputs changed. That holds
 * only while every prop stays referentially stable across the parent's renders
 * — when adding a prop, pass a primitive or a stably-memoized value (as `start`
 * is), never a fresh per-render closure or object literal, or the memo is
 * defeated for every row.
 */
export const SessionNode = memo(function SessionNode({
  item,
  isFocused,
  rowRef,
  index,
  start,
}: SessionNodeProps) {
  const client = useApiClient();
  const openCwd = useOpenCwd();
  const closeSession = useCloseSessionMutation(client);
  const deleteSession = useDeleteSessionMutation(client);
  const showError = useNotificationStore((state) => state.showError);
  const showInfo = useNotificationStore((state) => state.showInfo);
  const setFocusedSession = useNavStore((state) => state.setFocusedSession);
  const setActiveThread = useNavStore((state) => state.setActiveThread);
  // Whether this session has a pending permission request (a tool blocked on a
  // prompt in its terminal). Surfaced as a badge so a request on a non-focused
  // session is discoverable from the list; the actionable notice lives in the
  // session's conversation pane. Read here with a narrow boolean selector rather
  // than passed down from the pane: a permission notice arriving on ANY session
  // then re-renders only the row(s) whose flag actually flips, and the pane no
  // longer subscribes to the whole notices map (which would re-render every
  // visible row on each notice update).
  const needsPermission = useLiveStore(
    (state) => noticeOf(state.notices, item.session.id, 'permission') !== null,
  );
  // The launch stopped to ask the user to confirm its branch's own agent
  // settings. Only the focused session's screen shows the question, so the row
  // marks it, as the permission badge marks a blocked tool.
  const needsAgentSettings = item.agent_settings_confirmation !== null;
  // Running and unread are THREAD-keyed in the store, but the collapsed row
  // surfaces them differently:
  //
  // * `running` is scoped to the SESSION'S MAIN THREAD only. Sub-threads have
  //   their own spinners in the {@link ThreadTree} below, so OR-aggregating
  //   into the header lit the row spinner for sub-thread work that is already
  //   visibly running one row down — a duplicate signal. The main thread is
  //   the one reached from this card's header, so the header spinner answers
  //   "is the thing this card points at running?" and the tree answers the
  //   per-thread breakdown.
  // * `unread` is still OR-aggregated over every thread of the session (main
  //   + every sub-thread). The unread dot is the "finished while you were
  //   away" hint for the WHOLE session, so missing it on a sub-thread would
  //   silently hide a completed turn on a non-focused row.
  const sessionRunningThreads = useLiveStore(
    (state) => state.runningThreads[item.session.id],
  );
  // The session's running subagents fold into per-thread "running" too: a
  // subagent (a BACKGROUND one in particular) keeps its launching thread
  // running until it finishes, even past the launching turn's end. Including it
  // here lights the row spinner and suppresses the `unread && !running` dot
  // while any subagent runs on a thread of this session, so a thread reads as
  // "still working" — not "done while you were away" — until the subagent ends.
  const sessionRunningSubagents = useLiveStore(
    (state) => state.runningSubagents[item.session.id],
  );
  const unreadByThread = useLiveStore((state) => state.unread);
  // Whether this session's launch has not registered yet — still launching, or
  // still waiting for its repository's clone (see `isStartingStatus`). The row
  // is listed from the moment its first send was accepted, so this is a real
  // state a card can be in.
  const spawning = isStartingStatus(item.session.status);
  // Whether this session's launch ended without ever binding. Its row is kept,
  // so this too is a real state a card can be in — and it must not read as
  // `Closed`, which would invite a resume of a session that never started.
  const failed = item.session.status === 'failed';
  // The kebab menu's dropdown opens below the trigger, but each windowed row is
  // an absolutely-positioned `transform` stacking context, so the dropdown is
  // painted under the next row's card. While the menu is open, lift this row
  // above its siblings so the dropdown is visible (see the `zIndex` on `<li>`).
  const [menuOpen, setMenuOpen] = useState(false);
  // Build the row's absolute-positioning style from the primitive `start`
  // offset. Memoized because a mounted row's own offset only changes on
  // reorder/resize, so the style object keeps a stable identity across the
  // scroll commits that re-render the list — the stable identity the row's
  // `memo` bailout depends on (see the contract on the component above).
  const positionStyle = useMemo<CSSProperties | undefined>(
    () =>
      start === undefined
        ? undefined
        : {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            transform: `translateY(${start}px)`,
          },
    [start],
  );
  // This row's thread tree, carried by the session list itself: the row never
  // requests it, so mounting (a scroll back into view) costs nothing. It is read
  // from the same per-session cache entry the focused workspace refetches, so a
  // branch send's new thread shows here as soon as that targeted refetch lands.
  const threads = useListedSessionThreads(
    client,
    item.session.id,
    item.threads,
  );

  const label = sessionLabel(item);
  // Line 1: the local branch checked out in the launch directory at spawn time,
  // captured once by the backend on `insert_spawning_session`. Falls back to
  // the session label for sessions launched outside a git repo (or that
  // predate the snapshot — older databases store NULL). A delta-managed
  // `delta-<uuid>` branch shortens for display (the prefix is noise inside
  // delta and the 36-char UUID is unreadable); any other name passes through
  // unchanged. The full original name stays on the hover `title`.
  const branchAtLaunch = item.session.branch_at_launch;
  const branchDisplay =
    branchAtLaunch === null ? null : displayBranch(branchAtLaunch);
  // Line 2 left: the launch-time repository identity, captured at spawn time.
  // Prefer the backend's short `repository_display_name` label (e.g.
  // `org/repo`, normalised from the launch dir's `origin` URL — stable across
  // worktrees of the same clone). When that is `null` (a session launched
  // outside any git repo, or a legacy row that predates this column), fall
  // back to the cwd basename so the line still identifies the working
  // directory. On the primary path the tooltip carries `repo_root` (or `cwd`
  // when that is also `null`) so the user can still see exactly where the
  // session is running; on the fallback path the tooltip carries the cwd.
  // An empty `repoLabel` means no usable label and the line-2 left span is
  // omitted.
  //
  // Both the primary and the fallback path RTL-truncate ("left-end truncate"):
  // for a long `org/repo` we want the repo name preserved and the org clipped
  // (`…/repo` reads more usefully than `org/r…`), and the fallback path keeps
  // the meaningful tail of a long local path (e.g. `…/projects/delta`). One
  // truncation direction across both paths also keeps the visual presentation
  // consistent as a session transitions between the two (e.g. once a backend
  // adds `repository_display_name` for a previously fallback session).
  const repositoryDisplayName = item.session.repository_display_name;
  const repoRoot = item.session.repo_root;
  const cwd = item.session.cwd;
  const repoLabel = repositoryDisplayName ?? basename(cwd);
  const repoTooltip = repositoryDisplayName ? (repoRoot ?? cwd) : cwd;
  // Line 2 right: the pull request this session was opened from, a spawn-time
  // snapshot the backend records when the workdir was picked on the PR tab;
  // `null` for every other origin, and the slot then stays empty. The href is
  // rebuilt from `repository_display_name` plus the number, and is itself
  // `null` when that label names no GitHub repository — see `pullRequestUrl`.
  const pullRequest = item.session.pull_request_number;
  const pullRequestHref =
    pullRequest === null
      ? null
      : pullRequestUrl(repositoryDisplayName, pullRequest);
  // Show the sub-thread list only once the session has branched. The main
  // thread itself is never listed (it is reached by clicking this card's
  // header — see NavigatorPane); a session with no sub-threads shows no tree at
  // all. A sub-thread is any thread with a parent.
  const hasSubThreads = threads.some((t) => t.parent_thread_id !== null);

  // `unread` OR-aggregates over the session's threads for the collapsed row:
  // main plus every sub-thread (the list always carries the trunk).
  //
  // `running` deliberately only considers the main thread — sub-thread
  // spinners are rendered by the {@link ThreadTree} below, so the header
  // spinner answers "is the main thread running?" and avoids duplicating a
  // signal that is already visible one row down.
  const sessionThreadIds: ThreadId[] = threads.map((t) => t.id);
  const running = threadIsRunning(
    sessionRunningThreads,
    sessionRunningSubagents,
    item.main_thread_id,
  );
  // The dot is gated off the focused row: while a session is focused the user is
  // viewing it, and activating its threads clears their unread — but a just-
  // focused session may still hold unread on sub-threads not yet visited, which
  // is exactly what the per-thread badges in the tree are for. Mirror the prior
  // row behaviour (no dot on the focused row) and let the tree carry the detail.
  const unread =
    !isFocused && sessionThreadIds.some((id) => (unreadByThread[id] ?? 0) > 0);

  // Selecting a sub-thread switches the center pane to it. Focus the owning
  // session first (a focus switch clears the active thread), then set the
  // active thread — order matters so the activation is not cleared. Re-selecting
  // within the already-focused session is a no-op focus, leaving the active
  // thread set as expected.
  const selectThread = (threadId: ThreadId) => {
    setFocusedSession(item.session.id);
    setActiveThread(threadId);
  };

  return (
    // Horizontal inset (px-2) and the inter-card gap (pb-1.5) live *inside* the
    // measured box: the virtualizer measures `getBoundingClientRect().height`,
    // which excludes margins, so spacing expressed as margins would not be
    // accounted for and rows would overlap. Padding is included, so the gap is
    // preserved under windowing.
    <li
      ref={rowRef}
      data-index={index}
      // The virtualizer's positioning style, built from `start` and memoized
      // above; while the menu is open, merge in a raised `zIndex` so the
      // dropdown is not covered by the next row's card (sibling rows are
      // z-auto, painting in DOM order).
      style={menuOpen ? { ...positionStyle, zIndex: 20 } : positionStyle}
      // pb-1.5 is the inter-card gap (baked into each measured row). The first
      // card also needs that gap above it: the windowed rows are absolutely
      // positioned, so a `pt` on the list container is ignored — give the top
      // row a matching pt-1.5 so it is not flush against the panel top.
      className={cn('px-2 pb-1.5', index === 0 && 'pt-1.5')}
    >
      <div
        data-testid="session-card"
        // Names the card's session, so a test can address one session's card
        // among several without depending on its title or list position.
        data-session-id={item.session.id}
        className={cn(
          'rounded-md border bg-surface shadow-(--delta-card-shadow)',
          isFocused
            ? 'border-accent-disabled bg-accent/10 ring-1 ring-accent-disabled'
            : 'border-border-default hover:border-border-strong',
        )}
      >
        {/* The header is a 2-row × 3-column grid, not a flex row. The focus
            button spans both rows of the first two columns and joins the grid
            as a SUBGRID, so its own two lines are placed on the parent's
            tracks: line 1 (the branch) stretches across columns 1–2, line 2
            (the repo) takes column 1 and leaves column 2 to the PR link,
            which is a sibling of the button. A plain flex row cannot do this:
            a sibling there occupies its column for the full row height, so
            line 1 was being truncated by the PR link's width even though the
            link only sits under line 2. The button's area therefore overlaps
            the link's cell (column 2, row 2) on purpose, which is only allowed
            for EXPLICITLY placed items: auto-placement refuses to overlap and
            would push the button down to a fresh row below the link, so every
            item here names its start line. Column 2 is `auto` and collapses to
            nothing when there is no PR; the inter-column spacing lives on the
            link and the menu as margins (a grid gap would still open beside an
            empty column). */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] grid-rows-[auto_auto] gap-y-0.5 px-2 py-2">
          <button
            type="button"
            // Focus this session and return to its main thread. The main thread
            // is not listed in the tree, so clicking the card header is how you
            // reach it; `selectThread(main_thread_id)` focuses the session (a
            // focus switch clears the active thread) and then re-selects main,
            // which also covers re-clicking the already-focused session while
            // viewing one of its sub-threads.
            onClick={() => selectThread(item.main_thread_id)}
            className="col-start-1 col-span-2 row-start-1 row-span-2 grid min-w-0 grid-cols-subgrid grid-rows-subgrid text-left text-secondary"
            aria-current={isFocused ? 'true' : undefined}
            data-testid="session-node"
          >
            <span className="col-span-2 flex min-w-0 items-center gap-2">
              {/* `Starting` and `Failed` are two further states alongside Open
                  and Closed, and neither may read as `Closed` — that invites a
                  resume the server would refuse. `Starting` is normally a
                  status the user waits out (a second or so), and when a launch
                  wedges there, one they can act on: the kebab's `Close` cancels
                  it. `Failed` is where such a launch ends up; its card stays in
                  the list, and opening it explains why it never started and
                  offers Retry and Remove. */}
              <StatusDot
                tone={
                  spawning
                    ? 'amber'
                    : failed
                      ? 'red'
                      : item.open
                        ? 'green'
                        : 'slate'
                }
                title={
                  spawning
                    ? 'Starting'
                    : failed
                      ? 'Failed'
                      : item.open
                        ? 'Open'
                        : 'Closed'
                }
              />
              {/* Line 1: the *launch-time* local git branch, captured once on
                  spawn and never updated on resume or a later `git checkout`.
                  Distinct from the per-message `git_branch` carried on each
                  transcript line (a per-turn snapshot). Right-truncates: a
                  branch like `feat/some-very-long-name` should keep the
                  meaningful prefix and clip the tail (`feat/some-very…`), not
                  the other way around. Falls back to the session label when no
                  launch branch was recorded. */}
              <span
                className={cn(
                  'min-w-0 truncate text-left',
                  isFocused && 'font-medium text-accent',
                )}
                title={branchAtLaunch ?? label}
                data-testid="session-branch"
              >
                {branchDisplay ?? label}
              </span>
              {running && (
                // Compact: the rotating circle alone reads as "processing". The
                // Spinner's glyph is aria-hidden, so pair it with a
                // visually-hidden label for assistive tech. The header spinner
                // tracks the SESSION'S MAIN THREAD only — a sub-thread that is
                // running shows its own spinner inside {@link ThreadTree}, and
                // OR-aggregating both surfaces here would render two spinners
                // for the same activity.
                <span className="shrink-0" data-testid="session-running">
                  <Spinner />
                  <span className="sr-only">running</span>
                </span>
              )}
              {unread && !running && (
                // A static filled dot — deliberately NOT the rotating spinner —
                // marking a turn that completed while this session was in the
                // background. Running takes precedence (a session processing
                // again shows the spinner instead), so a stale dot never sits
                // next to a live spinner. Cleared when the session is focused.
                <span
                  className="shrink-0"
                  data-testid="session-unread"
                  title="Finished while you were away"
                >
                  <span
                    className="block h-2 w-2 rounded-full bg-accent"
                    aria-hidden
                  />
                  <span className="sr-only">unread</span>
                </span>
              )}
              {needsPermission && (
                <span className="shrink-0" data-testid="session-permission-badge">
                  <Badge tone="warning">permission</Badge>
                </span>
              )}
              {needsAgentSettings && (
                <span
                  className="shrink-0"
                  data-testid="session-agent-settings-badge"
                  title="Waits for you to confirm its branch’s agent settings"
                >
                  <Badge tone="warning">confirm</Badge>
                </span>
              )}
            </span>
            {/* Line 2: the launch-time repository identity.
                Both the primary (the backend's short `repository_display_name`)
                and the fallback (cwd basename) paths RTL-truncate ("left-end
                truncate") so the meaningful tail is preserved — `org/repo`
                clips the org and keeps the repo, a long local path keeps
                `…/projects/delta`. The repo span is omitted entirely when
                neither yields a usable label. The line's right-hand slot holds
                the originating PR, which is rendered OUTSIDE this button — see
                the sibling below. */}
            <span className="col-start-1 row-start-2 flex min-w-0 items-baseline text-caption text-fg-subtle">
              {repoLabel && (
                <span
                  className="min-w-0 flex-1 truncate text-left [direction:rtl]"
                  title={repoTooltip}
                  data-testid="session-repo"
                >
                  {repoLabel}
                </span>
              )}
            </span>
          </button>
          {/* The originating pull request, placed on the grid at line 2's
              right-hand cell (column 2, row 2 — see the header comment). It is
              a SIBLING of the focus button, never a descendant: a link inside a
              button is invalid HTML, and nesting it would also focus the
              session on the way to GitHub. Without a usable `org/repo` label
              there is no URL to link to, so the number renders as plain text
              instead of pointing somewhere invented. */}
          {pullRequest !== null &&
            (pullRequestHref === null ? (
              <span
                className="col-start-2 row-start-2 ml-2 self-end text-caption tabular-nums text-fg-subtle"
                data-testid="session-pull-request"
                title={`Pull request #${pullRequest}`}
              >
                {`#${pullRequest}`}
              </span>
            ) : (
              <a
                className="col-start-2 row-start-2 ml-2 self-end text-caption tabular-nums text-fg-subtle hover:text-fg hover:underline"
                data-testid="session-pull-request"
                href={pullRequestHref}
                target="_blank"
                rel="noopener noreferrer"
                // `#138` alone is not a name outside the card's visual
                // context, so spell the destination out for assistive tech —
                // the same sentence the hover title carries.
                aria-label={`Open pull request #${pullRequest} on GitHub`}
                title={`Open pull request #${pullRequest} on GitHub`}
              >
                {`#${pullRequest}`}
              </a>
            ))}
          {/* Column 3, spanning both rows and vertically centered against the
              two-line block.
              The trigger's dots are tinted in the provider hue — this IS the
              card's provider marker (an inline mark disturbed whichever text
              line it sat on, and colored the existing glyph instead). Color
              alone is not readable by everyone, so the trigger's accessible
              name carries the provider, and the two hues stay distinguishable
              from the resting text tone. */}
          <Menu
            className="col-start-3 row-start-1 row-span-2 ml-2 self-center"
            label={`Session actions for ${label} (${PROVIDER_METADATA[item.session.provider].label} session)`}
            triggerClassName={PROVIDER_TRIGGER_TINT[item.session.provider]}
            onOpenChange={setMenuOpen}
            openOnHover
            // Item order is fixed top-to-bottom:
            //   1. Open in VS Code — the primary "act on this session"
            //      affordance, so it takes the top slot the user's eye
            //      lands on first.
            //   2. Copy session ID — a passive, always-available utility.
            //   3. Close / Remove — destructive, so they sit at the bottom,
            //      and mutually exclusive on opposite conditions (see the
            //      items themselves): an open or starting card offers Close,
            //      a closed one offers Remove.
            items={[
              // Open the session's launch-time cwd in an external tool. Uses
              // the SESSION-LEVEL cwd (spawn-time fixed value), not any
              // per-turn cwd, so the menu answers "open the folder this
              // session runs in". A failure surfaces through the shared
              // {@link useOpenCwd} error toast — no local UI here.
              {
                label: `Open in ${DEFAULT_OPEN_CWD_HANDLER_LABEL}`,
                onSelect: () => openCwd(item.session.cwd),
              },
              {
                label: 'Copy session ID',
                onSelect: () => {
                  // Delta runs on localhost, so the page is a secure context and
                  // clipboard permission is granted by default; fire-and-forget
                  // is fine for local dogfooding. If we ever want toast feedback
                  // on failure, add it in a follow-up.
                  void navigator.clipboard.writeText(item.session.id);
                },
              },
              // Offered while the session is open, and while it is still
              // STARTING — a starting session is not `open` (nothing is bound
              // to it yet), but closing it is what cancels a launch that has
              // wedged: the server tears down whatever the launch stood up,
              // marks the row `failed` with a reason naming the close, and
              // reports a `spawn_failed`. The card stays, now failed, and its
              // screen offers Retry and Remove. Only an already-closed session
              // hides the item, where Close would be a no-op. A failed session
              // is offered Remove below instead.
              ...(item.open || spawning
                ? [
                    {
                      label: 'Close',
                      onSelect: () => closeSession.mutate(item.session.id),
                      tone: 'danger' as const,
                    },
                  ]
                : []),
              // The exact inverse of the condition above, so a card always
              // offers exactly one of Close and Remove — never both, never
              // neither. Removal takes the session off the list for good: its
              // rows go, and so do the worktree and `delta-<id>` branch Delta
              // created for it (and Delta's own clone it worked from, once no
              // session uses it) when they hold no work, while a worktree with
              // uncommitted files, an unmerged branch and the agent's own
              // transcript stay (see `DELETE /api/sessions/{id}`). No
              // confirmation dialog: opening the kebab and picking a red item
              // is already two steps, and Close — the other destructive-looking
              // action — has none either. A card that was reopened by another
              // tab since this list was fetched is refused server-side with a
              // 409 rather than silently removed.
              //
              // Both outcomes are said through the app-wide snackbar this
              // menu's `Open in VS Code` already uses, because selecting an
              // item closes the menu and an inline message would have nowhere
              // left to live. The refusal, because the card stays put and the
              // click would otherwise produce nothing. The success, because the
              // card vanishing under a red `Remove` reads as "my work is gone"
              // when anything that held work is still where it was. The line
              // states the rule for the worktree and branch, then names Delta's
              // own clone the session worked from when the answer says it was
              // removed or kept (with why), since that one may be gone from a
              // place the user does not look.
              ...(!item.open && !spawning
                ? [
                    {
                      label: 'Remove',
                      onSelect: () =>
                        deleteSession.mutate(item.session.id, {
                          onSuccess: (removal) => {
                            showInfo(
                              'Session removed',
                              [
                                'Its worktree and branch were removed only if Delta created them and they held no uncommitted or unmerged work; anything that did is kept.',
                                ...cloneSentences(removal),
                              ].join(' '),
                            );
                          },
                          onError: (error: unknown) => {
                            showError(
                              'Could not remove the session',
                              removalRefusalDetail(error),
                            );
                          },
                        }),
                      tone: 'danger' as const,
                    },
                  ]
                : []),
            ]}
          />
        </div>

        {hasSubThreads && (
          // No horizontal padding here: each tree row carries the card's inset
          // itself (see the `paddingLeft` in {@link ThreadTree}), so a first-level
          // row's arrow lines up with the header's status dot instead of sitting
          // one inset further in — which read as an indent the first level
          // does not have. A side effect is that a row's hover/active tint spans
          // the card's full inner width, like the header above it.
          <div
            className={cn(
              'border-t py-1.5',
              isFocused ? 'border-accent-disabled' : 'border-border-default',
            )}
          >
            <ThreadTree
              threads={threads}
              runningThreads={sessionRunningThreads}
              runningSubagents={sessionRunningSubagents}
              onSelectThread={selectThread}
            />
          </div>
        )}
      </div>
    </li>
  );
});
