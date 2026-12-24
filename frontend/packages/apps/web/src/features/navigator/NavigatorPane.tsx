import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { SessionId } from '@delta/model';
import type { RateLimitWindow, SessionListItem } from '@delta/wire-gen';
import {
  Button,
  cn,
  Meter,
  Panel,
  ProviderName,
  Spinner,
  StatusDot,
  type DotTone,
} from '@delta/ui-kit';
import {
  useLatestReleaseQuery,
  useVersionQuery,
  type ConnectionStatus,
} from '@delta/api-client';
import { useApiClient } from '../../data/apiContext';
import { useLiveStore } from '../../store/liveStore';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import { useComposerStore } from '../../store/composerStore';
import { SessionNode } from './SessionNode';
import { NavigatorToggle } from './NavigatorToggle';
import { useUpdateControl } from './UpdateControl';
import { launchesFirst } from './launchesFirst';
import { heldOrder } from './heldOrder';
import { useSessionSwitchShortcut } from './useSessionSwitchShortcut';
import { footerRateLimitGroups } from './footerRateLimitGroups';
import {
  computeBudgetLinePercentage,
  formatObservedAt,
  formatResetCountdown,
} from './rateLimitReset';
import {
  UNKNOWN_WINDOW_LABEL,
  windowBucketCount,
  windowLabel,
} from './rateLimitWindow';

/**
 * Estimated height of a collapsed session card, in pixels. Only a seed for the
 * virtualizer's spacer math: each rendered row reports its true height back via
 * `measureElement` (ResizeObserver-backed), so the focused card expanding its
 * thread tree is measured rather than assumed. The session list's scrollbar is
 * hidden (`scrollbar-none`), so the brief estimate-vs-actual jitter that the
 * spacer approach can cause is not visible.
 */
const ESTIMATED_SESSION_NODE_HEIGHT = 64;

/**
 * Extra rows rendered above and below the visible window. A small buffer keeps
 * scrolling smooth (rows exist before they scroll into view) while still
 * recycling off-screen DOM so the node count stays bounded regardless of how
 * many sessions have loaded.
 */
const SESSION_OVERSCAN = 8;

export interface NavigatorPaneProps {
  /**
   * The loaded sessions so far, in the server's open-first order: every live
   * session, newest-created first, then the closed ones, most-recently-active
   * first.
   * Rendered in that order, except that the launches this window is still
   * tracking are pinned above it (see {@link launchesFirst}).
   */
  sessions: SessionListItem[];
  /** Whether more session pages remain to be fetched. */
  hasMoreSessions: boolean;
  /** Whether the next session page is currently in flight. */
  isLoadingMoreSessions: boolean;
  /** Request the next session page (cursor-paginated). */
  onLoadMoreSessions: () => void;
}

const CONNECTION_TONE: Record<ConnectionStatus, DotTone> = {
  connecting: 'amber',
  open: 'green',
  closed: 'red',
};

const CONNECTION_TITLE: Record<ConnectionStatus, string> = {
  connecting: 'Server connection: connecting…',
  open: 'Server connection: connected',
  closed: 'Server connection: disconnected',
};

// Short status word shown beside the dot in the footer when either the
// connection is not open or the workspace version has not yet loaded. When
// the socket is open AND the version has resolved, the label swaps to
// `Delta <version>` (see the render site) — the dot itself still carries the
// live connection state, so the label doubles as a build-identity readout in
// the steady state without losing the disconnect/reconnect feedback.
const CONNECTION_LABEL: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  open: 'Connected',
  closed: 'Disconnected',
};

/**
 * Plus glyph marking the "New session" header action so it reads as an
 * affordance to create something. Decorative — always `aria-hidden`, so the
 * button's accessible name stays its "New session" label. This file is the
 * only user.
 */
function PlusIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

/**
 * Gear glyph marking the footer "Settings" entry so it reads as a button.
 * Decorative — always `aria-hidden`, so the button's accessible name stays its
 * "Settings" label. This file is the only user.
 */
function SettingsIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

/**
 * One account-wide rate-limit row in the footer: a label derived from the
 * window's `duration_seconds` by {@link windowLabel} (`5h`, `7d`, `30m`, or
 * {@link UNKNOWN_WINDOW_LABEL} when the provider reported no length), a
 * {@link Meter} bar, the percentage, and a compact relative reset countdown.
 * Rows share the same neutral dark accent; they are told apart by their label,
 * not colour. The fill is anchored to the right edge of the track and grows
 * leftward (see the `className` passed at the call site), so the bar's right
 * edge represents the moment of reset. The caller maps this over the windows
 * the account actually reported, so there is always a window to render; a
 * `null` percentage within it reads as 0%.
 *
 * A 1px budget-line marker is overlaid on the bar at the right edge of the
 * current bucket (the window split into `bucketCount` equal parts, derived
 * from the window's own duration by {@link windowBucketCount} — 7 days for a
 * 7-day window, 5 hours for a 5-hour one, and so on for any other duration).
 * It steps one bucket to the left each time the clock crosses a boundary:
 * right after a reset the line is at `1 / bucketCount` from the right (the
 * first bucket's share is fair game); on the final bucket the line reaches the
 * left edge (the whole window is fair game). To keep the hairline crisp
 * regardless of zoom and device-pixel-ratio, the marker is pinned to `left: 0`
 * and driven by `transform: translateX(<integer px>)` — the same trick the
 * thread-timeline playhead uses to avoid the sub-pixel shimmer that fractional
 * `right: NN.NN%` values cause. Its color switches from `bg-fg` to
 * `bg-surface` (the panel background token — the color-negative of the fill's
 * `bg-fg-muted` in every theme) as soon as the fill overtakes it. Overlaying
 * the surface color on the fill maxes out contrast in dark / light / sepia
 * alike, so the over-pace case reads at a glance even where fill and line
 * overlap. The invariant remains: fill INSIDE (right of) the line = within
 * this bucket's share; fill CROSSING (left of) the line = over-pace.
 *
 * The numeric percentage cell is sized to `3ch` — a snug `99%` fit in the
 * monospace tabular column — and right-aligns its text so the trailing `↻`
 * reset countdown column lines up across every rendered row for the common
 * 0–99% case without needing to zero-pad shorter numbers into a `021%` form.
 * A `100%` reading lets the cell grow to its natural width, which nudges that
 * row's reset column a few pixels right; that is acceptable given how rare a
 * full-window 100% reading is in practice.
 *
 * The row uses a monospace family on purpose so EVERY character — digits, `%`,
 * the `↻` reset glyph, the letters in `5d04h` / `02h13m`, and any spaces —
 * sits in a fixed-width cell, which is what keeps every row's columns aligned
 * regardless of how many the account reports. Tabular-figures (`tabular-nums`)
 * alone equalises digit glyphs only, leaving symbols and letters at
 * proportional widths — so it is not sufficient here.
 *
 * `restoredObservedAt` (epoch ms) marks a row whose reading was restored from
 * `localStorage` on reload, was already over an hour old at that point, and
 * has not been restated by the server since. It is `null` — the row renders
 * exactly like a live one — for a reading restored while still fresh, which a
 * mid-work reload produces; `staleRateLimitsObservedAt` in `statusPersistence`
 * owns that cut. A marked row is rendered de-emphasized and its Meter title
 * names when the reading was taken, rather than being hidden: an unreset
 * window's percentage is still a meaningful lower bound, since other devices
 * can only have added to it. Only the PERCENTAGE is stale — the `↻` countdown
 * and the budget line are derived from `resets_at` and the current clock at
 * render time, so they stay exact on a restored row and are neither frozen nor
 * hidden.
 */
function RateLimitRow({
  window: rateWindow,
  fillClassName,
  meterClassName,
  restoredObservedAt,
  testId,
}: {
  window: RateLimitWindow;
  fillClassName: string;
  meterClassName?: string;
  restoredObservedAt: number | null;
  testId: string;
}) {
  // Both the label and the pacing come from the window's own duration, so a
  // provider Delta has never rendered before needs no code here.
  const duration = rateWindow.duration_seconds;
  const label = windowLabel(duration) ?? UNKNOWN_WINDOW_LABEL;
  const percentage = rateWindow.used_percentage ?? 0;
  // Unclamped, unlike the bar: an over-limit window reads e.g. `104%`. The
  // meter announces this same text so a screen reader matches the screen.
  const readout = `${Math.round(percentage)}%`;
  const reset =
    rateWindow.resets_at !== null
      ? formatResetCountdown(rateWindow.resets_at)
      : null;
  // The budget line paces spending across the window, so it needs BOTH the
  // reset instant and the window's length. A window missing either is shown
  // without a marker rather than with one drawn against a guessed duration.
  const budgetLinePercentage =
    rateWindow.resets_at !== null && duration !== null
      ? computeBudgetLinePercentage(
          rateWindow.resets_at,
          duration,
          windowBucketCount(duration),
        )
      : null;
  // Track the meter container's live pixel width so the marker's translateX
  // offset can be rounded to an integer — see the docstring above for why the
  // percentage-based `right` positioning was replaced with translateX.
  const trackRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const set = () => setTrackWidth(el.clientWidth);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const restored = restoredObservedAt !== null;
  // The tooltip is where the reading's age is reachable — the row itself has
  // no column to spare, and its `↻` countdown means something else entirely.
  const title = restored
    ? `${label} rate limit: ${readout} used — last observed ${formatObservedAt(restoredObservedAt)}`
    : `${label} rate limit: ${readout} used`;
  return (
    <div
      className={cn(
        'flex items-center gap-1.5 font-mono text-code text-fg-muted',
        // Opacity rather than a dimmer colour token: it de-emphasizes the
        // whole row — label, bar, percentage, countdown — by the same amount
        // in dark, light and sepia alike, with no new per-theme value to keep
        // readable.
        restored && 'opacity-60',
      )}
      data-testid={testId}
      // Structural marker for the restored state, so tests and e2e can assert
      // it without depending on the opacity class.
      data-stale={restored ? 'true' : undefined}
    >
      <span className="w-5 shrink-0 text-fg-subtle">{label}</span>
      <div ref={trackRef} className="relative flex-1 min-w-0">
        <Meter
          value={percentage}
          fillClassName={fillClassName}
          className={meterClassName}
          title={title}
          valueText={readout}
        />
        {budgetLinePercentage !== null && trackWidth > 0 && (
          <span
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 left-0 w-px ${
              percentage > budgetLinePercentage ? 'bg-surface' : 'bg-fg'
            }`}
            style={{
              transform: `translateX(${Math.round(
                trackWidth * (1 - budgetLinePercentage / 100),
              )}px)`,
            }}
            data-testid={`${testId}-budget-line`}
          />
        )}
      </div>
      <span
        className="inline-block min-w-[3ch] shrink-0 text-right"
        data-testid={`${testId}-pct`}
      >
        {readout}
      </span>
      {reset !== null && (
        <span
          className="shrink-0 text-fg-subtle"
          data-testid={`${testId}-reset`}
        >
          {`↻ ${reset}`}
        </span>
      )}
    </div>
  );
}

/**
 * The left pane: a session → thread nested tree, plus a "New" affordance and
 * the live connection status. Each session's open/closed state is shown by its
 * status dot, so no separate count is rendered. Per-session state — a pending
 * permission request and an in-flight turn (running) — is surfaced on the
 * owning session's row rather than globally, so it is clear which session it
 * refers to. Top-level nodes are sessions; every session that has branched
 * shows its thread tree expanded (carried by its list item — see SessionNode).
 */
export function NavigatorPane({
  sessions,
  hasMoreSessions,
  isLoadingMoreSessions,
  onLoadMoreSessions,
}: NavigatorPaneProps) {
  const client = useApiClient();
  // Delta workspace version. Pre-formatted server-side (`v0.2.1` on a release
  // build, `v0.2.1+dev.<sha>` on a local one — see `crate::version`), held
  // in-memory only (no localStorage) — the query is cached for the page
  // lifetime and only re-fetched on reload, which is the only path that can
  // change the running server's version.
  //
  // The `Delta ` prefix is UI copy, prepended at render time. Not baked into
  // the backend so the version identifier itself stays free of a marketing
  // string — a future non-navigator surface (e.g. a settings-panel readout)
  // can render it without stripping the prefix back off.
  const versionQuery = useVersionQuery(client);
  const version = versionQuery.data?.version ?? null;
  // A published release newer than the running server, from the server's last
  // background check (`null` when there is nothing to tell). Re-asked by the
  // hook once shortly after the first answer, then hourly, so a page left open
  // learns about a release without a reload. The same answer says what may be
  // offered beside the notice and how a download of it is going.
  const latestRelease = useLatestReleaseQuery(client).data ?? null;
  const newerRelease = latestRelease?.newer ?? null;
  // What this build may do about that release: a phrase for the footer row,
  // or a problem block under it (see `useUpdateControl`).
  const update = useUpdateControl(latestRelease);

  // The launches this window started and still tracks, newest first, lead the
  // list — so a launch that fails stays in view instead of sinking below every
  // open session (see `launchesFirst`). The registry is oldest first.
  const spawns = useLiveStore((state) => state.spawns);
  const liveRows = useMemo(
    () =>
      launchesFirst(
        sessions,
        spawns.map((spawn) => spawn.sessionId).reverse(),
      ),
    [sessions, spawns],
  );
  // While the mouse is over the list, the cards stay in the order they had when
  // it arrived, so a card does not slide away just as the user clicks it; the
  // live order returns once the pointer leaves (see `heldOrder`). Touch input
  // has no hover to hold the order for.
  const [heldIds, setHeldIds] = useState<SessionId[] | null>(null);
  const rows = useMemo(
    () => (heldIds === null ? liveRows : heldOrder(liveRows, heldIds)),
    [liveRows, heldIds],
  );
  const holdOrder = (event: PointerEvent<HTMLUListElement>) => {
    if (event.pointerType !== 'touch') {
      setHeldIds(rows.map((item) => item.session.id));
    }
  };
  const releaseOrder = () => setHeldIds(null);

  // The Panel body is the scroll container; the virtualizer reads its scroll
  // position and viewport height to decide which rows to render.
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  // The default `measureElement` is ResizeObserver-backed: each rendered row
  // reports its real height, so the focused card growing/shrinking its thread
  // tree re-measures instead of corrupting the positions of the rows below it.
  // Rows opt into measurement by attaching `virtualizer.measureElement` as their
  // ref (see below); `estimateSize` is only the spacer seed before measurement.
  //
  // `getItemKey` keys the measurement cache by session id, not by index. The
  // list is open-first: open sessions keep their creation-order places, but
  // closed ones are activity-ordered, and opening or closing a session carries
  // it across the groups (as does a launch being pinned to the top or
  // released, or the order held under the pointer let go) — either way the
  // rows below reindex. With the default index key, each row would inherit the
  // cached height of whichever session previously sat at its index — a tall
  // threaded card's height landing on a short collapsed one, leaving gaps (and
  // vice versa, overlaps). Keying by
  // id makes a measured height travel with its session across reorders, so the
  // spacers stay correct.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollBodyRef.current,
    estimateSize: () => ESTIMATED_SESSION_NODE_HEIGHT,
    overscan: SESSION_OVERSCAN,
    getItemKey: (index) => rows[index].session.id,
  });

  const virtualItems = virtualizer.getVirtualItems();

  // Ctrl+Tab / Ctrl+Shift+Tab in the desktop app move the focus through the
  // rows in the order rendered here — launches pinned on top, and the order
  // held under the pointer — and scroll the focused card into view.
  const rowIds = useMemo(() => rows.map((item) => item.session.id), [rows]);
  useSessionSwitchShortcut(rowIds, (index) =>
    virtualizer.scrollToIndex(index, { align: 'auto' }),
  );

  // Scroll-triggered page loading, driven off the virtual range rather than a
  // DOM sentinel: once the window reaches the last loaded session, fetch the
  // next page. This replaces the earlier IntersectionObserver trigger, which
  // could not see a sentinel that windowing keeps unmounted until scrolled to.
  useEffect(() => {
    const lastItem = virtualItems[virtualItems.length - 1];
    if (!lastItem) {
      return;
    }
    if (
      lastItem.index >= rows.length - 1 &&
      hasMoreSessions &&
      !isLoadingMoreSessions
    ) {
      onLoadMoreSessions();
    }
  }, [
    virtualItems,
    rows.length,
    hasMoreSessions,
    isLoadingMoreSessions,
    onLoadMoreSessions,
  ]);

  const connection = useLiveStore((state) => state.connection);
  // Account-wide rate limits, keyed by provider (see RateLimitsByProvider in
  // statusTypes). The footer is the natural home for this app-global state;
  // `footerRateLimitGroups` decides which providers it lists.
  const rateLimitsByProvider = useLiveStore((state) => state.rateLimits);
  // The providers whose windows are still a restored guess — an observation
  // over an hour old (a fresher restore is left looking live) that no live
  // snapshot has restated — mapped to when each was observed. Drives the
  // de-emphasized styling below; the map shrinks (never grows) as live
  // snapshots land, so the rows return to normal without a reload.
  const restoredRateLimitsObservedAt = useLiveStore(
    (state) => state.restoredRateLimitsObservedAt,
  );
  // Per-session notices (a pending permission request driving the row's badge)
  // are read inside each SessionNode with a narrow selector, not subscribed to
  // here: a notice arriving on any session must not re-render the whole pane —
  // and thus every visible row — when only the affected row's badge changes.
  // Running and unread are THREAD-keyed in the store now, so each SessionNode
  // OR-aggregates them over its own threads (and shows them per thread in its
  // tree). The collapsed-row spinner/dot is therefore computed inside the node
  // rather than passed down from here. A running subagent (foreground or
  // background) is folded into that per-thread "running" — see SessionNode —
  // so the row's spinner already covers it; the navigator shows no separate
  // subagent count.
  const focusedSessionId = useNavStore((state) => state.focusedSessionId);
  // Memoized because this pane re-renders on every scroll frame of the windowed
  // session list, and the lookup walks the whole loaded list.
  const rateLimitGroups = useMemo(
    () =>
      footerRateLimitGroups(
        sessions,
        focusedSessionId,
        rateLimitsByProvider,
        restoredRateLimitsObservedAt,
      ),
    [
      sessions,
      focusedSessionId,
      rateLimitsByProvider,
      restoredRateLimitsObservedAt,
    ],
  );
  const settingsOpen = useNavStore((state) => state.settingsOpen);
  const openSettings = useNavStore((state) => state.openSettings);
  const startNewSession = useNavStore((state) => state.startNewSession);
  const collapsed = useNavStore((state) => state.navigatorCollapsed);
  const setNewSessionWorkdir = useComposerStore(
    (state) => state.setNewSessionWorkdir,
  );
  const resetNewSessionLaunchOptions = useComposerStore(
    (state) => state.resetNewSessionLaunchOptions,
  );
  return (
    <Panel
      className="border-r border-border-default"
      headerClassName="px-2"
      bodyRef={scrollBodyRef}
      // The session list is a side panel; hide its scrollbar entirely (no bar,
      // no reserved column) so it never shows a stray blank strip. It still
      // scrolls via wheel/trackpad. The transcript pane keeps its hover-reveal
      // scrollbar (Panel's default).
      bodyClassName="scrollbar-none"
      header={
        // The header holds the toggle that collapses this list and the primary
        // action: a "New session" CTA, styled as an outlined button (transparent with a thin border, a faint
        // fill on hover) so it reads clearly as a button while staying lighter
        // than a solid fill. It always (re)starts the new-session flow even when
        // already in that state — changing focus is not enough, the new-session
        // screen now leads with the inline 3-tab picker (PR / Repository /
        // Directory) so no modal is opened from here. Reset any prior selection
        // for a clean start — clearing the workdir also drops its provenance
        // (any PR pick), and the launch options reseed. The header padding
        // is set to `px-2` (via `headerClassName`) so the row lines up
        // with the body's 8px content column.
        <div className="flex w-full items-center gap-2">
          {/* Collapsed, the list floats beside the rail, which has the toggle
              in this very place. */}
          {!collapsed && <NavigatorToggle />}
          <Button
            variant="ghost"
            size="sm"
            className="min-w-0 flex-1 justify-start border border-border-strong text-fg"
            onClick={() => {
              startNewSession();
              setNewSessionWorkdir(null);
              resetNewSessionLaunchOptions();
            }}
          >
            <PlusIcon className="h-3.5 w-3.5" />
            New session
          </Button>
        </div>
      }
      footer={
        // A quiet utility bar, distinct from the primary action up top. The
        // account rate-limit meters stack ABOVE the connection row, grouped by
        // provider — one row per window that account reported. In a thread
        // that is the one group of the focused session's provider; on the
        // new-session screen it is every provider that has reported windows
        // (see `footerRateLimitGroups`). A group carries a provider-name
        // caption only when the selector says so: on the new-session screen,
        // where the provider is not chosen yet and rows are labeled by
        // duration only (two providers can report windows of the same
        // length); in a thread the caption would be redundant, since the user
        // knows the session's provider. Below the meters: the live connection
        // status (dot + a status word like "Connected") on the left, and an
        // icon-only Settings entry on the right (claude.ai-style, opens the
        // settings dialog overlaid on the workspace).
        <div className="flex flex-col gap-1.5">
          {rateLimitGroups.length > 0 && (
            <div className="flex flex-col gap-2 pt-1.5" data-testid="rate-limits">
              {rateLimitGroups.map((group) => (
                <div
                  key={group.provider}
                  className="flex flex-col gap-1"
                  data-testid={`rate-limits-${group.provider}`}
                >
                  {group.showHeading && (
                    <ProviderName
                      provider={group.provider}
                      className="text-caption"
                    />
                  )}
                  {group.windows.map((window, index) => {
                    // A window carries no id, so its label — its duration,
                    // which IS its identity — names the row: it is both React's
                    // key and the testId suffix (`rate-limit-5h` /
                    // `rate-limit-7d` still mean the rows they always did). A
                    // window whose length the provider did not report falls
                    // back to its position, which is stable because the
                    // provider sends the windows in a stable order. The ids are
                    // unique within a group only; the group container
                    // disambiguates across providers.
                    const rowId =
                      windowLabel(window.duration_seconds) ?? `w${index + 1}`;
                    return (
                      <RateLimitRow
                        key={rowId}
                        window={window}
                        // Shared neutral accent — rows are told apart by the
                        // label.
                        fillClassName="bg-fg-muted"
                        // `flex justify-end` on the Meter's outer track pushes
                        // its inner fill div to the right edge, so the bar
                        // grows leftward from the reset side without modifying
                        // the Meter primitive.
                        meterClassName="flex justify-end"
                        // Per provider: one account can be a restored guess
                        // while another is live.
                        restoredObservedAt={group.restoredObservedAt}
                        testId={`rate-limit-${rowId}`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            {/*
              data-connection exposes the live connection state structurally so
              the e2e suites can wait on disconnect/reconnect transitions without
              depending on the dot's color classes or title wording.
            */}
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span
                className="inline-flex px-1"
                data-testid="connection-indicator"
                data-connection={connection}
              >
                <StatusDot
                  tone={CONNECTION_TONE[connection]}
                  title={CONNECTION_TITLE[connection]}
                />
              </span>
              {/*
                Label, update notice and update control wrap as whole phrases:
                when they do not fit on one line, the later ones move under the
                label instead of any breaking mid-phrase.
              */}
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                {/*
                  Label semantics: in the steady state (connection is `open` AND
                  the version has resolved) the label reads `Delta <version>`,
                  turning the always-visible connection row into a passive
                  build-identity readout. The status dot on its left still
                  encodes the live connection state, so a disconnect is not
                  silenced by the label swap. Non-`open` states (`connecting` /
                  `closed`) keep the previous connection wording so a dropped
                  socket still surfaces the "Disconnected" text; `open` with a
                  pending or failed version query also falls back to the
                  previous `Connected` copy so the row never renders blank or
                  broken. `data-testid="connection-label"` gates the unit test
                  without depending on the text.

                  `font-mono` is applied only in the version-showing branch —
                  the version string is a code-like identifier (sha suffix,
                  dot-separated build metadata) and the rest of the codebase
                  renders such values in mono (paths, sha short refs, PR head
                  refs — grep `font-mono` under `packages/apps/web/src`), so
                  the steady-state label matches that convention. The connection
                  fallback copy stays in the ambient sans typography.
                */}
                <span
                  className={cn(
                    'whitespace-nowrap text-caption text-fg-muted',
                    connection === 'open' &&
                      version !== null &&
                      'font-mono text-code',
                  )}
                  data-testid="connection-label"
                >
                  {connection === 'open' && version !== null
                    ? `Delta ${version}`
                    : CONNECTION_LABEL[connection]}
                </span>
                {/*
                  The update notice: a link to the newer release's page, which
                  opens outside the app (`target="_blank"`; the desktop shell
                  sends new-window links to the default browser). Shown only
                  while the server reports a newer release.
                */}
                {newerRelease !== null && (
                  <a
                    className="whitespace-nowrap font-mono text-caption text-accent hover:underline"
                    data-testid="newer-release"
                    href={newerRelease.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Delta ${newerRelease.version} is out: open its release page`}
                  >
                    {`${newerRelease.version} available`}
                  </a>
                )}
                {/*
                  Beside the notice, what this build may do about it: Update
                  (desktop release build), a rebuild hint (desktop local
                  build), or nothing (browser). A phrase of its own, so the row
                  still wraps only between whole phrases.
                */}
                {update.phrase}
              </span>
            </span>
            {/*
              Icon-only Settings button: aria-label carries the accessible name
              since the gear glyph has no text, while data-testid and aria-pressed
              keep the existing wiring and the e2e/unit hooks stable.
            */}
            <Button
              variant="ghost"
              size="sm"
              className={cn(
                'px-1.5 -mr-2.5',
                settingsOpen && 'bg-surface-elevated-hover text-fg',
              )}
              data-testid="settings-entry"
              aria-label="Settings"
              aria-pressed={settingsOpen}
              onClick={openSettings}
            >
              <SettingsIcon className="h-4 w-4" />
            </Button>
          </div>
          {/*
            An update problem — an install that failed or that Delta cannot
            run, or a downloaded file that failed verification — as a block
            of its own under the row, at the footer's full width: its command
            and actions would not read as a phrase beside the label.
          */}
          {update.problem}
        </div>
      }
    >
      {focusedSessionId === NEW_SESSION_FOCUS && (
        <div
          className="mx-2 mb-1.5 mt-1.5 rounded-lg border border-accent-disabled bg-accent/10 px-2 py-2 text-caption text-accent shadow-xs ring-1 ring-accent-disabled"
          data-testid="new-session-node"
        >
          New session — send the first message to start it.
        </div>
      )}

      {/*
        Windowed session list. The `<ul>` is a spacer sized to the full virtual
        height (getTotalSize); only the rows in the current window (+overscan)
        are mounted, each absolutely positioned by the virtualizer. This bounds
        the live DOM-node count regardless of how many sessions have loaded.
      */}
      <ul
        data-testid="sessions-list"
        className="relative w-full"
        style={{ height: virtualizer.getTotalSize() }}
        onPointerEnter={holdOrder}
        onPointerLeave={releaseOrder}
      >
        {virtualItems.map((virtualRow) => {
          const item = rows[virtualRow.index];
          // Props are kept memo-friendly (stable/primitive): `rowRef` is the
          // virtualizer's stable `measureElement`, `start` is the raw offset the
          // row turns into its own memoized style, and focus/close/permission
          // are handled inside the row rather than via fresh per-render
          // closures. Combined with `memo(SessionNode)`, a scroll commit — or an
          // unrelated pane-level store update — no longer re-renders every
          // visible row, only the rows whose own inputs changed.
          return (
            <SessionNode
              key={item.session.id}
              rowRef={virtualizer.measureElement}
              index={virtualRow.index}
              start={virtualRow.start}
              item={item}
              isFocused={focusedSessionId === item.session.id}
            />
          );
        })}
      </ul>

      {/*
        While the next page is in flight, surface a small loading row below the
        windowed list. The fetch itself is triggered from the virtualizer's
        range (see the effect above), not from this element.
      */}
      {hasMoreSessions && isLoadingMoreSessions && (
        <div
          data-testid="sessions-load-more"
          className="flex justify-center px-3 pb-3 pt-1 text-caption text-fg-subtle"
        >
          <Spinner label="loading more" />
        </div>
      )}
    </Panel>
  );
}
