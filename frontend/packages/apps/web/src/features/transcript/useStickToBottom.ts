import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from 'react';
import type { ThreadId } from '@delta/model';
import type { Message, Thread } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import type { StreamingMessage } from '../../store/liveStore';

/**
 * Distance from the bottom (in px) under which the transcript is considered
 * "at the bottom" and keeps following new content.
 */
const STICK_THRESHOLD_PX = 64;

/**
 * Whether the document holds a non-empty selection with an end inside `root`.
 * Scrolling `root` would carry that selection out of view.
 */
function hasSelectionIn(root: HTMLElement): boolean {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return false;
  }
  if (selection.toString() === '') {
    return false;
  }
  const range = selection.getRangeAt(0);
  return root.contains(range.startContainer) || root.contains(range.endContainer);
}

/**
 * How far (px) the top of `card` lies above the visible top of the scroll
 * region `body`, or 0 when it is visible. The body's top padding is the reserve
 * under the floating top region (breadcrumb, timeline), which covers that
 * strip of the body, so the visible top starts below it. A card with no box
 * (not laid out) has no top to show.
 */
function hiddenAboveBy(body: HTMLElement, card: HTMLElement): number {
  const cardBox = card.getBoundingClientRect();
  if (cardBox.height === 0) {
    return 0;
  }
  const cover = parseFloat(getComputedStyle(body).paddingTop) || 0;
  const visibleTop = body.getBoundingClientRect().top + cover;
  return Math.max(0, visibleTop - cardBox.top);
}

interface StickToBottomArgs {
  /** The active thread, or null for the cold-start / new-session state. */
  activeThread: Thread | null;
  /** True for the new-session composer state. */
  newSession: boolean;
  /** The thread's rendered-kind messages; their growth re-sticks. */
  messages: Message[];
  /** The send-activity row count; an increase forces stick. */
  pendingCount: number;
  /** The live assistant preview; its growth re-sticks. */
  streaming: StreamingMessage | null;
  /** The child chip a breadcrumb "go up" wants to land on, if any. */
  scrollToChildRef: RefObject<ThreadId | null>;
  /** Drop the hovered sub-thread chip's highlight. */
  setHoveredBranchTitle: (title: string | null) => void;
}

/**
 * Stick-to-bottom for the transcript body: follow new content while the user
 * is near the bottom, land on the latest message of a newly focused thread,
 * and stay put while a timeline jump lands. Returns the body ref the scroll
 * region binds, the stick flag, and the last message's content length (a
 * content-change signal other effects key on).
 */
export function useStickToBottom({
  activeThread,
  newSession,
  messages,
  pendingCount,
  streaming,
  scrollToChildRef,
  setHoveredBranchTitle,
}: StickToBottomArgs) {
  // Stick-to-bottom: auto-scroll the transcript when new content arrives, but
  // only while the user is already near the bottom (so reading scrollback is
  // never yanked away). The scroll region is the Panel body.
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const prevPendingRef = useRef(pendingCount);
  // A card's arrival held back by a selection in the transcript (see
  // `revealTail`): what to bring into view once the selection is cleared or the
  // user scrolls down, or `null` when nothing is held back.
  const heldRevealRef = useRef<{ card: HTMLElement | null } | null>(null);
  // The body's `scrollTop` at the last scroll event, to tell a scroll down.
  const lastScrollTopRef = useRef(0);

  // The pending timeline-jump intent (set atomically with a cross-lane
  // active-thread switch by the overlay). While an intent for THIS lane is
  // live the pane must land on the jump target, never the lane's tail: the
  // thread-change effect skips its stick-to-bottom jump (below) and the scroll
  // listener refuses to re-arm stick from the jump's own programmatic
  // scrollIntoView — even when the target sits near the tail and the landing
  // scroll clamps at the bottom. Only a genuine user scroll (after the intent
  // is consumed) re-arms stick. Subscribing reactively is cheap: the intent
  // flips at most twice per cross-lane jump (set, then cleared on settle). The
  // ref mirror lets the scroll listener read the latest value without
  // re-binding its native listener every render.
  const activeThreadJumpTarget = useNavStore(
    (state) => state.activeThreadJumpTarget,
  );
  const jumpTargetRef = useRef(activeThreadJumpTarget);
  useLayoutEffect(() => {
    jumpTargetRef.current = activeThreadJumpTarget;
  }, [activeThreadJumpTarget]);
  // The active thread id mirrored into a ref so the once-bound scroll listener
  // can compare a live jump intent's lane against the pane's current lane
  // without re-binding on every thread switch.
  const activeThreadIdRef = useRef<ThreadId | null>(activeThread?.id ?? null);
  useLayoutEffect(() => {
    activeThreadIdRef.current = activeThread?.id ?? null;
  }, [activeThread?.id]);

  // Bring a tail card that just arrived into view. Aligning the body's bottom
  // shows the whole tail when it fits; when the cards together are taller than
  // the pane, that leaves the top of the arriving card — where its question is
  // — above the visible area, so the body is scrolled back until that top
  // shows. The reader then starts at the card's top, so stick is disarmed:
  // following the tail would carry that top away again.
  const showCard = useCallback((card: HTMLElement | null) => {
    heldRevealRef.current = null;
    stickRef.current = true;
    const el = bodyRef.current;
    if (!el) {
      return;
    }
    el.scrollTop = el.scrollHeight;
    if (card === null || !card.isConnected) {
      return;
    }
    const hidden = hiddenAboveBy(el, card);
    if (hidden > 0) {
      el.scrollTop -= hidden;
      stickRef.current = false;
    }
  }, []);

  // Carry out a reveal that was held back, returning whether it scrolled. A
  // card that went in the meantime (answered in the terminal, dismissed) has
  // nothing left to reveal, so the held reveal is dropped instead.
  const revealHeld = useCallback(
    (card: HTMLElement | null) => {
      if (card !== null && !card.isConnected) {
        heldRevealRef.current = null;
        return false;
      }
      showCard(card);
      return true;
    },
    [showCard],
  );

  // A reveal held back by a selection happens once the selection is gone. A
  // press of the mouse collapses the selection before the user lets go, and is
  // often the start of the next selection (copying a second passage of the
  // same message), so while a button is down the check waits for its release:
  // a drag that selects again keeps the reveal held back.
  useEffect(() => {
    let pressed = false;
    const revealIfCleared = () => {
      const held = heldRevealRef.current;
      const el = bodyRef.current;
      if (pressed || held === null || !el || hasSelectionIn(el)) {
        return;
      }
      revealHeld(held.card);
    };
    const onPress = () => {
      pressed = true;
    };
    const onRelease = () => {
      pressed = false;
      revealIfCleared();
    };
    // A release outside the window is never delivered; leaving the window
    // ends the press as far as this check is concerned.
    const onBlur = () => {
      pressed = false;
    };
    document.addEventListener('selectionchange', revealIfCleared);
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('pointerup', onRelease, true);
    window.addEventListener('pointercancel', onRelease, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('selectionchange', revealIfCleared);
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('pointerup', onRelease, true);
      window.removeEventListener('pointercancel', onRelease, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [revealHeld]);

  // Recompute "is the user near the bottom?" on every scroll so the
  // stick-to-bottom effects know whether to follow new content.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      return;
    }
    const onScroll = () => {
      const scrolledDown = el.scrollTop > lastScrollTopRef.current;
      lastScrollTopRef.current = el.scrollTop;
      // A timeline jump into this lane is landing: its programmatic
      // scrollIntoView fires a scroll event just like a user scroll, and for a
      // near-tail target it clamps at the bottom. Re-arming stick here would
      // glue the pane to the tail and then live content would push the
      // jump target off-screen. So while an intent for this lane is live, never
      // arm — keep stick disarmed and let the jump land on its target. The
      // intent is cleared a couple of frames after the scroll settles (see the
      // overlay), so a genuine user scroll afterwards re-arms normally.
      const jump = jumpTargetRef.current;
      if (jump !== null && jump.threadId === activeThreadIdRef.current) {
        stickRef.current = false;
        return;
      }
      // The user scrolling down while a card's reveal is held back by their
      // selection is the user moving on: bring the card into view.
      const held = heldRevealRef.current;
      if (held !== null && scrolledDown && revealHeld(held.card)) {
        return;
      }
      stickRef.current =
        el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [revealHeld]);

  // The last message's content length lets streaming/incremental appends to the
  // same message count as a content change, so growing replies keep scrolling.
  const lastContentLength =
    messages.length > 0
      ? JSON.stringify(messages[messages.length - 1].content).length
      : 0;

  // When the user sends, their own pending entry must always be visible at the
  // bottom, so force stick on a pending-count increase for the active thread.
  if (pendingCount > prevPendingRef.current) {
    stickRef.current = true;
  }
  prevPendingRef.current = pendingCount;

  // On active-thread change, reset to stick and jump to the latest of the newly
  // focused thread, and drop any lingering hover highlight (navigating away via
  // the navigator or breadcrumb does not fire the chip's mouseleave).
  useLayoutEffect(() => {
    setHoveredBranchTitle(null);
    // A reveal held back on the thread left behind is not this thread's.
    heldRevealRef.current = null;
    // A breadcrumb "go up" navigation wants to land on the origin chip, not the
    // bottom: skip the stick-to-bottom jump and let the scroll effect take over.
    if (scrollToChildRef.current !== null) {
      stickRef.current = false;
      return;
    }
    // A timeline-initiated cross-lane jump switched into this lane and wants to
    // land on the message the playhead picked, not the lane's tail. Read the
    // intent synchronously in this same commit (the overlay set it atomically
    // with the active-thread switch) and skip the stick-to-bottom jump — the
    // overlay's scheduleScrollAfterRender places the pane on the target, and
    // the scroll listener above keeps stick disarmed through the landing.
    // Branches exactly like the breadcrumb precedent above. Read the store
    // directly (not the ref mirror) so this does not depend on the
    // jump-target sync layout effect having run first in this commit.
    const jumpTarget = useNavStore.getState().activeThreadJumpTarget;
    if (jumpTarget !== null && jumpTarget.threadId === activeThread?.id) {
      stickRef.current = false;
      return;
    }
    stickRef.current = true;
    const el = bodyRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeThread?.id, newSession]);

  // Keyed on the rendered content changing: jump to the bottom after paint when
  // sticking.
  useLayoutEffect(() => {
    if (!stickRef.current) {
      return;
    }
    const el = bodyRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
    // The live preview grows in place (its own bubble, not a `messages` entry),
    // so its text length is a content-change signal too — keep following it.
  }, [messages.length, lastContentLength, pendingCount, streaming?.text.length]);

  // The Panel footer (notifications, Composer, queue, chips) sits outside the
  // scroll region and has a variable height: when a notice appears or the
  // composer grows, the footer expands and this `flex-1` body shrinks. That
  // shrink reduces the scroll viewport without firing a scroll or content
  // change, so the content effects above never re-run and the latest content
  // slips below the fold. Observe the body's size and re-stick on resize so the
  // bottom stays pinned. Setting `scrollTop` does not alter layout, so this
  // cannot trigger a ResizeObserver feedback loop.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (!stickRef.current) {
        return;
      }
      el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The interactive question and permission cards at the tail arrive as live
  // notices, not messages, so none of the signals above sees them. A card's
  // arrival is treated like the user's own send: the turn is blocked until it
  // is answered, so it is always brought into view, re-arming stick. Reading
  // `stickRef` here would not do: a card can land in the same frame as the
  // floating overlay shrinking (the send-activity strip settling), whose padding change
  // clamps `scrollTop`, and the scroll event that clamp fires is only read
  // after the card has grown the body — so it looks like the user scrolled
  // away and disarms stick. Later size changes of the card (an inline error)
  // follow the tail only while stick is armed (`restick`).
  //
  // `card` is the card that arrived; it is the one brought into view when the
  // cards do not all fit (`showCard`). One exception holds the reveal back:
  // while the user has text selected in the transcript, scrolling would carry
  // the selection out of view mid-copy. The card is still shown and announced
  // as usual; it is brought into view once the selection is cleared or the
  // user scrolls down.
  const revealTail = useCallback(
    (card: HTMLElement | null) => {
      const el = bodyRef.current;
      if (el && hasSelectionIn(el)) {
        heldRevealRef.current = { card };
        return;
      }
      showCard(card);
    },
    [showCard],
  );
  // A reveal held back by a selection holds the card's later size changes back
  // too: following the tail then is the same scroll the hold keeps away from
  // the selection, and the held reveal brings the card into view afterwards.
  const restick = useCallback(() => {
    if (!stickRef.current || heldRevealRef.current !== null) {
      return;
    }
    const el = bodyRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  return { bodyRef, stickRef, lastContentLength, revealTail, restick };
}
