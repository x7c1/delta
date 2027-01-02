import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useResolveSessionDiscussionMutation } from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { Board, SessionDiscussionEntry } from '@delta/wire-gen';
import { CrossIcon } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { ResizeHandle } from '../workspace/ResizeHandle';
import { DiscussionIcon } from './BoardIcons';
import { CommentReply } from './CommentReply';
import { DiscussionList, ShowResolvedButton } from './DiscussionList';
import { DiscussionView, type Notified } from './DiscussionView';
import { isAbout, itemKey, itemName } from './comments';
import { BOARD_TOP_ROOM } from './fitView';
import { KIND_NAMES, type BoardItem } from './items';
import { forgetNotNotified, forgetNotNotifiedAnswered, keptReplyPlaces } from './keptReplies';
import type { CommentReveal } from './useBoardComments';

/**
 * The least height the reader can give the drawer, px: its heading, its input
 * and a line or so of comments.
 */
export const MIN_DRAWER_HEIGHT = 168;
/** What a drawer made taller leaves of the drawing, under the row at its top, px. */
export const MIN_DRAWING_HEIGHT = BOARD_TOP_ROOM + 96;

/**
 * The comment drawer at the bottom of the board column, open on one node,
 * edge, lane or group (`item`) of `board`: not floating over the drawing, which stays in
 * view above it and moves when the agent changes the board. It names what it
 * is about beside the discussions' icon — whether that is a node, an arrow, a
 * lane or a group is said to assistive technology only, since an arrow's name
 * already reads `A → B` — and shows either the list of the discussions on it or
 * one discussion, open:
 *
 * - With no discussion on the item, the input that starts one (see
 *   `CommentReply`).
 * - With one, that discussion, open; with two or more, their list (see
 *   `DiscussionList`), in the server's order (those awaiting the agent's
 *   reply first). A row opens its discussion.
 * - An open discussion shows its comments oldest first and, under them, the
 *   input that replies in it. While the item has more than one discussion, "All
 *   discussions" goes back to the list.
 * - "New discussion", in the list and in an open discussion, shows the input
 *   that starts another discussion on the item; once its first comment is sent,
 *   the drawer opens the new discussion.
 * - An open discussion offers "Resolve", which hides it without deleting it:
 *   the drawer then shows what it shows first without it. The discussions the
 *   person resolved count toward none of the above — not the list, not whether
 *   the drawer opens the only discussion — and the list ends in "Show N
 *   resolved", which lists them; with every discussion on the item resolved,
 *   the input that starts one shows it instead. A resolved discussion, open,
 *   offers "Reopen" in place of its reply input.
 *
 * Only the open discussion is marked read. A comment asked for from outside
 * (`reveal`) opens its discussion, and is scrolled to and marked for a moment
 * once it is read in. Moved to another item, the drawer starts over with what
 * it shows first.
 *
 * It is as tall as its comments, up to half the column, until its top edge is
 * dragged: it then has that height (`height`) whatever it shows. A double-click
 * on the edge gives it its own height again.
 *
 * Escape anywhere in it, or its close button, closes it (`onClose`). Closing it,
 * or moving it to another item, forgets the warnings that the agent was not
 * notified of a comment on the item; a reply from the agent in the discussion
 * forgets its warning too.
 *
 * When `item` has left the board while a comment about it was being written
 * (`gone`), it stays open with the name the item last had, says the item is
 * gone, and keeps the text in view to copy, with no way to send it.
 */
export function BoardCommentDrawer({
  sessionId,
  path,
  board,
  item,
  gone = false,
  discussions,
  reveal,
  focus,
  onClose,
  height,
  onResize,
}: {
  sessionId: SessionId;
  path: string;
  board: Board;
  item: BoardItem;
  /** Whether `item` is no longer on the board. */
  gone?: boolean;
  /** Every discussion of the board, in the server's order. */
  discussions: readonly SessionDiscussionEntry[];
  /** What the drawer was last opened on, with the comment asked for, if any. */
  reveal: CommentReveal | null;
  /** Each new object puts the focus in the input (see `CommentReply`). */
  focus: object | null;
  onClose: () => void;
  /** The height the reader gave it, px, or `null` for its own. */
  height: number | null;
  onResize: (height: number | null) => void;
}) {
  const onItem = discussions.filter((entry) => isAbout(entry, item));
  useForgetNotNotified(sessionId, path, item, onItem);
  const about = onItem.filter((entry) => !entry.resolved);
  const resolved = onItem.filter((entry) => entry.resolved);
  // The comment each discussion last told the agent of from here, by discussion
  // id.
  const [notified, setNotified] = useState<ReadonlyMap<string, Notified>>(new Map());
  const key = itemKey(item);
  const { shown, openDiscussion, showList, startNew, onStarted, startOver, ask } = useDrawerView(
    key,
    about,
    resolved,
    gone ? keptReplyPlaces(sessionId, path, item) : null,
    reveal,
    focus,
  );
  const discussionId = shown.kind === 'discussion' ? shown.id : null;
  const openResolved = discussionId !== null && resolved.some((entry) => entry.id === discussionId);
  const resolution = useResolveSessionDiscussionMutation(useApiClient(), sessionId);
  const setResolved = (id: string, to: boolean) =>
    resolution.mutate(
      { path, discussionId: id, resolved: to },
      // Resolved, it is put away; reopened, it stays open, to be replied in.
      { onSuccess: () => (to ? startOver() : openDiscussion(id)) },
    );
  const resolutionError =
    resolution.isError && resolution.variables.discussionId === discussionId ? resolution.error : null;
  // The name it last had on the board, for once it is gone.
  const named = itemName(board, item);
  const [lastName, setLastName] = useState<{ key: string; name: string } | null>(null);
  if (named !== null && (lastName?.key !== key || lastName.name !== named)) {
    setLastName({ key, name: named });
  }
  const name = named ?? (lastName?.key === key ? lastName.name : item.id);
  const { scroller, content, onScroll, scrollTo, follow } = useStickToBottom();
  // The list is read from its top, a discussion from its newest comment.
  const viewed = viewName(shown);
  useLayoutEffect(() => {
    follow(viewed !== 'list');
  }, [follow, viewed]);
  const total = about.length + resolved.length;
  const back: { label: string; go: () => void } | null =
    shown.kind === 'list'
      ? null
      : total > 1 && (about.length > 0 || openResolved)
        ? { label: 'All discussions', go: () => showList(openResolved) }
        : shown.kind === 'new' && about.length === 1
          ? { label: 'Back to the discussion', go: () => openDiscussion(about[0].id) }
          : null;
  const offersNew = shown.kind !== 'new' && !gone;
  const offersResolve = !openResolved && !gone;

  const drawer = useRef<HTMLElement>(null);
  const resizeTo = useCallback(
    (asked: number) => {
      const column = drawer.current?.parentElement?.clientHeight ?? 0;
      onResize(
        Math.round(Math.max(MIN_DRAWER_HEIGHT, Math.min(asked, column - MIN_DRAWING_HEIGHT))),
      );
    },
    [onResize],
  );

  return (
    <section
      ref={drawer}
      data-testid="board-comment-drawer"
      aria-label={`Comments on ${name}`}
      className="relative flex min-h-0 shrink-0 flex-col border-t border-border-strong bg-surface"
      // A height given in a taller window still leaves some of the drawing.
      style={
        height === null
          ? { maxHeight: '50%' }
          : { height, maxHeight: `max(50%, calc(100% - ${MIN_DRAWING_HEIGHT}px))` }
      }
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <ResizeHandle
        label="Resize comments"
        edge="top"
        onResize={resizeTo}
        onReset={() => onResize(null)}
      />
      {/* The space below is the heading's, not the comments', so that comments
          scrolled under it are cut off a little short of the name. */}
      <header className="flex shrink-0 flex-wrap items-center justify-end gap-x-2 px-3 pt-2 pb-1">
        <h3 className="flex min-w-16 flex-1 items-center gap-1.5 text-secondary text-fg">
          <DiscussionIcon size={20} className="delta-board-discussion-icon delta-board-discussion-open" />
          <span className="min-w-0 truncate">
            <span className="sr-only">{KIND_NAMES[item.kind]}</span>{' '}
            <span data-testid="board-comment-target" className="font-medium">
              {name}
            </span>
          </span>
        </h3>
        {/* Beside the name rather than on a row of their own, which would take
            the room of a comment from a drawer at its least height. Only in
            a pane too narrow for both do they wrap below it. */}
        <div className="flex max-w-full flex-wrap items-center justify-end gap-x-2">
          {back !== null && (
            <NavButton onClick={back.go}>
              <span aria-hidden>‹</span> {back.label}
            </NavButton>
          )}
          {offersResolve && discussionId !== null && (
            <NavButton onClick={() => setResolved(discussionId, true)} disabled={resolution.isPending}>
              Resolve
            </NavButton>
          )}
          {offersNew && <NavButton onClick={startNew}>New discussion</NavButton>}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comments"
            title="Close comments (Esc)"
            className="-mr-1.5 shrink-0 rounded-sm p-1 text-fg-muted transition-colors hover:bg-surface-elevated-hover hover:text-fg"
          >
            <CrossIcon size={16} />
          </button>
        </div>
      </header>
      <div
        ref={scroller}
        onScroll={onScroll}
        // Positioned, so that what the comments place absolutely (their
        // `sr-only` text) is clipped here and does not stretch the pane.
        className="relative min-h-0 flex-1 overflow-y-auto px-1.5 py-1"
      >
        <div ref={content} className="flex flex-col gap-2">
          {shown.kind === 'list' ? (
            <DiscussionList
              sessionId={sessionId}
              path={path}
              discussions={about}
              resolved={resolved}
              showResolved={shown.resolved}
              focus={ask}
              onOpen={openDiscussion}
              onShowResolved={showList}
            />
          ) : shown.kind === 'discussion' ? (
            <DiscussionView
              key={shown.id}
              sessionId={sessionId}
              path={path}
              item={item}
              discussionId={shown.id}
              entry={onItem.find((entry) => entry.id === shown.id)}
              reveal={shown.reveal}
              onReveal={scrollTo}
              notified={notified.get(shown.id) ?? null}
            />
          ) : (
            <>
              <p className="px-1.5 text-caption text-fg-subtle">
                {about.length > 0
                  ? 'A new discussion.'
                  : resolved.length > 0
                    ? 'Every discussion here is resolved.'
                    : 'No comments yet.'}
              </p>
              {about.length === 0 && resolved.length > 0 && (
                <ShowResolvedButton count={resolved.length} onClick={() => showList(true)} />
              )}
            </>
          )}
        </div>
      </div>
      {gone && (
        <p
          role="status"
          data-testid="board-comment-gone"
          className="shrink-0 px-3 pt-1 text-caption text-warning"
        >
          This {KIND_NAMES[item.kind].toLowerCase()} is no longer on the board, so the comment
          cannot be sent. Copy the text to keep it.
        </p>
      )}
      {resolutionError !== null && (
        <p role="alert" className="shrink-0 px-3 pt-1 text-caption text-danger">
          {resolutionError.message}
        </p>
      )}
      {openResolved && discussionId !== null && !gone ? (
        <ReopenBar
          focus={ask}
          disabled={resolution.isPending}
          onReopen={() => setResolved(discussionId, false)}
        />
      ) : (
        shown.kind !== 'list' && (
          <CommentReply
            key={key}
            sessionId={sessionId}
            path={path}
            item={item}
            gone={gone}
            discussionId={discussionId}
            focus={ask}
            onStarted={onStarted}
            onNotified={(discussion, index, notice) =>
              setNotified((map) => new Map(map).set(discussion, { index, notice }))
            }
            onEscape={onClose}
          />
        )
      )}
    </section>
  );
}

/**
 * Forget the not-notified warnings on `item` (see `keptReplies`) once the
 * drawer closes on it, and, while it is open, that of each discussion in
 * `onItem` the agent has replied in since.
 */
function useForgetNotNotified(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  onItem: readonly SessionDiscussionEntry[],
) {
  useEffect(() => {
    forgetNotNotifiedAnswered(sessionId, path, item, onItem);
  });
  // By the item's key, so that a new object for the same item is not taken
  // for a move to another item.
  const latest = useRef(item);
  useLayoutEffect(() => {
    latest.current = item;
  });
  const key = itemKey(item);
  useEffect(() => {
    const closed = latest.current;
    return () => forgetNotNotified(sessionId, path, closed);
  }, [sessionId, path, key]);
}

function NavButton({
  onClick,
  disabled = false,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="shrink-0 rounded-sm px-1.5 py-0.5 text-caption text-fg-muted transition-colors hover:bg-surface-elevated-hover hover:text-fg disabled:opacity-50"
    >
      {children}
    </button>
  );
}

/**
 * What stands in place of the reply input under a resolved discussion: it takes
 * no reply until it is reopened. Each new `focus` object puts the focus on
 * "Reopen".
 */
function ReopenBar({
  focus,
  disabled,
  onReopen,
}: {
  focus: object | null;
  disabled: boolean;
  onReopen: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focus !== null) {
      button.current?.focus();
    }
  }, [focus]);
  return (
    <div
      data-testid="board-comment-resolved"
      className="flex shrink-0 items-center gap-2 px-3 pt-1 pb-overlay-inset"
    >
      <p className="min-w-0 flex-1 text-caption text-fg-subtle">
        Resolved. Reopen it to reply.
      </p>
      <button
        ref={button}
        type="button"
        onClick={onReopen}
        disabled={disabled}
        className="shrink-0 rounded-md border border-border-strong px-2.5 py-1 text-caption text-fg transition-colors hover:bg-surface-elevated-hover disabled:opacity-50"
      >
        Reopen
      </button>
    </div>
  );
}

/**
 * What the drawer shows: the list of the item's discussions, one discussion
 * open (with the comment asked for from outside to reveal in it, if that is
 * what opened it), or the input that starts a new discussion.
 */
type DrawerView =
  | { kind: 'list'; resolved: boolean }
  | { kind: 'new' }
  | { kind: 'discussion'; id: string; reveal: CommentReveal | null };

/** A view the person or a request chose, for the item `key`. */
interface Chosen {
  key: string;
  view: DrawerView;
  /** A discussion just started here, which the board's list may not name yet. */
  started?: boolean;
}

/** Which view `view` is, to tell two apart. */
function viewName(view: DrawerView): string {
  return view.kind === 'discussion' ? `discussion\u0000${view.id}` : view.kind;
}

/** What the drawer shows first on an item with `about` discussions not resolved. */
function firstView(about: readonly SessionDiscussionEntry[]): DrawerView {
  if (about.length === 0) {
    return { kind: 'new' };
  }
  return about.length === 1
    ? { kind: 'discussion', id: about[0].id, reveal: null }
    : { kind: 'list', resolved: false };
}

/**
 * What the drawer shows once its item is gone, given the view it showed last
 * (`last`) and where text is typed and not sent on the item (`kept`): that
 * view while text is typed there, otherwise one where text is; `null` when
 * neither is a discussion or a new discussion.
 */
function goneView(last: DrawerView | null, kept: readonly (string | null)[]): DrawerView | null {
  const writes = last !== null && last.kind !== 'list' ? last : null;
  if (writes !== null && kept.includes(writes.kind === 'discussion' ? writes.id : null)) {
    return writes;
  }
  const place = kept[0];
  if (place === undefined) {
    return writes;
  }
  return place === null ? { kind: 'new' } : { kind: 'discussion', id: place, reveal: null };
}

/**
 * Which view the drawer on the item `key` shows, and the ways to move between
 * them. A view chosen stays while it still makes sense: a discussion while the
 * item has it, resolved or not (or it was just started here), the list while
 * there are two or more discussions and one is not resolved, or while it shows
 * the resolved ones and there are some; otherwise the drawer shows what it
 * shows first, from the discussions not resolved (`about`), and `startOver`
 * goes back to that. Once the item
 * is gone (`kept` names where text is typed and not sent on it, see
 * `keptReplyPlaces`), it keeps the discussion or the new discussion it showed
 * last while text is typed there, and otherwise shows one where text is, so
 * that the text it stays open for is in view. A new `reveal` naming a comment
 * opens that comment's discussion.
 *
 * `ask` is the focus to put in what is shown: `focus` as given, and a new
 * object each time the person moves, so the input or the list takes it.
 */
function useDrawerView(
  key: string,
  about: readonly SessionDiscussionEntry[],
  resolved: readonly SessionDiscussionEntry[],
  kept: readonly (string | null)[] | null,
  reveal: CommentReveal | null,
  focus: object | null,
) {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [seenReveal, setSeenReveal] = useState<CommentReveal | null>(null);
  if (reveal !== seenReveal) {
    setSeenReveal(reveal);
    if (reveal !== null && reveal.comment !== null) {
      setChosen({
        key,
        view: { kind: 'discussion', id: reveal.comment.discussionId, reveal },
      });
    }
  } else if (chosen !== null && chosen.key !== key) {
    setChosen(null);
  }
  const [ask, setAsk] = useState(focus);
  const [seenFocus, setSeenFocus] = useState(focus);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    setAsk(focus);
  }

  const view = chosen !== null && chosen.key === key ? chosen.view : null;
  const holds =
    view !== null &&
    (view.kind === 'new' ||
      (view.kind === 'list' &&
        (about.length > 1 ||
          (resolved.length > 0 && (about.length > 0 || view.resolved)))) ||
      (view.kind === 'discussion' &&
        (chosen?.started === true ||
          about.some((entry) => entry.id === view.id) ||
          resolved.some((entry) => entry.id === view.id))));
  const now = holds ? view : firstView(about);
  // What was shown while the item was on the board: once it is gone, its
  // discussions are no longer listed, and the drawer stays where the text was
  // typed.
  const [held, setHeld] = useState<{ key: string; view: DrawerView } | null>(null);
  if (
    kept === null &&
    (held === null || held.key !== key || viewName(held.view) !== viewName(now))
  ) {
    setHeld({ key, view: now });
  }
  const shown =
    kept === null
      ? now
      : (goneView(held !== null && held.key === key ? held.view : null, kept) ?? now);

  const move = useCallback(
    (next: DrawerView) => {
      setChosen({ key, view: next });
      setAsk({});
    },
    [key],
  );
  const openDiscussion = useCallback(
    (id: string) => move({ kind: 'discussion', id, reveal: null }),
    [move],
  );
  const showList = useCallback(
    (showResolved = false) => move({ kind: 'list', resolved: showResolved }),
    [move],
  );
  const startNew = useCallback(() => move({ kind: 'new' }), [move]);
  const onStarted = useCallback(
    (id: string) =>
      setChosen({
        key,
        view: { kind: 'discussion', id, reveal: null },
        started: true,
      }),
    [key],
  );
  const startOver = useCallback(() => {
    setChosen(null);
    setAsk({});
  }, []);
  return { shown, openDiscussion, showList, startNew, onStarted, startOver, ask };
}

/** How near the bottom the discussions may be scrolled and still follow it, px. */
const STICK_DISTANCE = 24;

/**
 * Keeps the discussions scrolled to their bottom as they grow — a reply that
 * arrives, a comment sent, a discussion read in — and as the drawer is resized,
 * while the reader is at the bottom, as a chat does; scrolled up to read, they
 * stay where they are. They open at the bottom, the newest comment in view.
 *
 * `follow` starts over at the bottom, following it, or at the top, staying
 * there, for a view of the drawer just shown.
 *
 * `scrollTo` brings one comment to the middle, or to the top when it is taller
 * than the drawer, which counts as the reader scrolling there.
 */
function useStickToBottom() {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useEffect(() => {
    const box = scroller.current;
    const inner = content.current;
    // jsdom has no ResizeObserver.
    if (box === null || inner === null || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (stuck.current) {
        box.scrollTop = box.scrollHeight;
      }
    });
    observer.observe(inner);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const onScroll = useCallback(() => {
    const box = scroller.current;
    if (box !== null) {
      stuck.current = box.scrollHeight - box.scrollTop - box.clientHeight <= STICK_DISTANCE;
    }
  }, []);
  const scrollTo = useCallback(
    (comment: HTMLElement) => {
      const box = scroller.current;
      if (box === null) {
        return;
      }
      const { top, height } = comment.getBoundingClientRect();
      const above = Math.max(0, (box.clientHeight - height) / 2);
      box.scrollTop += top - box.getBoundingClientRect().top - above;
      // At once, not on the scroll event, which the observer may come before.
      onScroll();
    },
    [onScroll],
  );
  const follow = useCallback((bottom: boolean) => {
    stuck.current = bottom;
    const box = scroller.current;
    if (box !== null) {
      box.scrollTop = bottom ? box.scrollHeight : 0;
    }
  }, []);
  return { scroller, content, onScroll, scrollTo, follow };
}
