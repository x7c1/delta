import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionId } from '@delta/model';
import type { Board, SessionCommentThreadEntry } from '@delta/wire-gen';
import { CrossIcon } from '@delta/ui-kit';
import { ResizeHandle } from '../workspace/ResizeHandle';
import { ThreadIcon } from './BoardIcons';
import { CommentReply } from './CommentReply';
import { CommentThreadView, type Notified } from './CommentThreadView';
import { isAbout, itemKey, itemName } from './comments';
import { KIND_NAMES, type BoardItem } from './items';
import type { CommentReveal } from './useBoardComments';

/**
 * The least height the reader can give the drawer, px: its heading, its input
 * and a line or so of comments.
 */
export const MIN_DRAWER_HEIGHT = 168;
/** What a drawer made taller leaves of the drawing, px. */
export const MIN_DRAWING_HEIGHT = 96;

/**
 * The comment drawer at the bottom of the board column, open on one node,
 * edge, lane or group (`item`) of `board`: not floating over the drawing, which stays in
 * view above it and moves when the agent changes the board. It names what it
 * is about beside the threads' icon — whether that is a node, an arrow, a lane or a
 * group is said to assistive technology only, since an arrow's name already reads
 * `A → B` — shows the threads on it in the server's order (those awaiting the
 * agent's reply first), each with its comments oldest first, and ends in an
 * input that replies in a thread or, when there is none, starts one (see
 * `CommentReply`). With several threads, the input writes in the first until
 * another is chosen.
 *
 * A comment asked for from outside (`reveal`) is scrolled to and marked for a
 * moment once it is read in, and the input then writes in its thread.
 *
 * It is as tall as its comments, up to half the column, until its top edge is
 * dragged: it then has that height (`height`) whatever it shows. A double-click
 * on the edge gives it its own height again.
 *
 * Escape anywhere in it, or its close button, closes it (`onClose`).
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
  threads,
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
  /** Every thread of the board, in the server's order. */
  threads: readonly SessionCommentThreadEntry[];
  /** What the drawer was last opened on, with the comment asked for, if any. */
  reveal: CommentReveal | null;
  /** Each new object puts the focus in the input (see `CommentReply`). */
  focus: object | null;
  onClose: () => void;
  /** The height the reader gave it, px, or `null` for its own. */
  height: number | null;
  onResize: (height: number | null) => void;
}) {
  const about = threads.filter((entry) => isAbout(entry, item));
  const [chosen, setChosen] = useState<{ key: string; id: string } | null>(null);
  // The comment each thread last told the agent of from here, by thread id.
  const [notified, setNotified] = useState<ReadonlyMap<string, Notified>>(new Map());
  const key = itemKey(item);
  const chosenId =
    chosen !== null && chosen.key === key && about.some((entry) => entry.id === chosen.id)
      ? chosen.id
      : (about[0]?.id ?? null);
  // The name it last had on the board, for once it is gone.
  const named = itemName(board, item);
  const [lastName, setLastName] = useState<{ key: string; name: string } | null>(null);
  if (named !== null && (lastName?.key !== key || lastName.name !== named)) {
    setLastName({ key, name: named });
  }
  const name = named ?? (lastName?.key === key ? lastName.name : item.id);
  const { scroller, content, onScroll, scrollTo } = useStickToBottom();
  const revealed = reveal?.comment?.threadId;
  const onReveal = useCallback(
    (comment: HTMLElement) => {
      scrollTo(comment);
      if (revealed !== undefined) {
        setChosen({ key, id: revealed });
      }
    },
    [scrollTo, key, revealed],
  );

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
      <header className="flex shrink-0 items-center gap-2 px-3 pt-2 pb-1">
        <h3 className="flex min-w-0 flex-1 items-center gap-1.5 text-secondary text-fg">
          <ThreadIcon size={20} className="delta-board-thread-icon delta-board-thread-open" />
          <span className="min-w-0 truncate">
            <span className="sr-only">{KIND_NAMES[item.kind]}</span>{' '}
            <span data-testid="board-comment-target" className="font-medium">
              {name}
            </span>
          </span>
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close comments"
          title="Close comments (Esc)"
          className="-mr-1.5 shrink-0 rounded-sm p-1 text-fg-muted transition-colors hover:bg-surface-elevated-hover hover:text-fg"
        >
          <CrossIcon size={16} />
        </button>
      </header>
      <div
        ref={scroller}
        onScroll={onScroll}
        // Positioned, so that what the comments place absolutely (their
        // `sr-only` text) is clipped here and does not stretch the pane.
        className="relative min-h-0 flex-1 overflow-y-auto px-1.5 py-1"
      >
        <div ref={content} className="flex flex-col gap-2">
          {about.length === 0 ? (
            <p className="px-1.5 text-caption text-fg-subtle">No comments yet.</p>
          ) : (
            about.map((entry) => (
              <CommentThreadView
                key={entry.id}
                sessionId={sessionId}
                path={path}
                entry={entry}
                chosen={entry.id === chosenId}
                reveal={reveal?.comment?.threadId === entry.id ? reveal : null}
                onReveal={onReveal}
                notified={notified.get(entry.id) ?? null}
                onChoose={about.length > 1 ? () => setChosen({ key, id: entry.id }) : null}
              />
            ))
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
      <CommentReply
        key={key}
        sessionId={sessionId}
        path={path}
        item={item}
        gone={gone}
        threadId={chosenId}
        focus={focus}
        onNotified={(threadId, index, notice) =>
          setNotified((map) => new Map(map).set(threadId, { index, notice }))
        }
        onEscape={onClose}
      />
    </section>
  );
}

/** How near the bottom the threads may be scrolled and still follow it, px. */
const STICK_DISTANCE = 24;

/**
 * Keeps the threads scrolled to their bottom as they grow — a reply that
 * arrives, a comment sent, a thread read in — and as the drawer is resized, while the reader is at the
 * bottom, as a chat does; scrolled up to read, they stay where they are. They
 * open at the bottom, the newest comment in view.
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
  return { scroller, content, onScroll, scrollTo };
}
