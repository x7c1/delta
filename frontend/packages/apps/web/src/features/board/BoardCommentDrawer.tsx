import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionId } from '@delta/model';
import type { Board, SessionCommentThreadEntry } from '@delta/wire-gen';
import { CrossIcon, ThreadIcon } from './BoardIcons';
import { CommentReply } from './CommentReply';
import { CommentThreadView, type Notified } from './CommentThreadView';
import { isAbout, itemKey, itemName } from './comments';
import type { CommentReveal } from './useBoardComments';
import type { BoardItem } from './useBoardEditor';

/**
 * The comment drawer at the bottom of the board column, open on one node or
 * edge (`item`) of `board`: not floating over the drawing, which stays in
 * view above it and moves when the agent changes the board. It names what it
 * is about beside the threads' icon — whether that is a node or an arrow is
 * said to assistive technology only, since an arrow's name already reads
 * `A → B` — shows the threads on it in the server's order (those awaiting the
 * agent's reply first), each with its comments oldest first, and ends in an
 * input that replies in a thread or, when there is none, starts one (see
 * `CommentReply`). With several threads, the input writes in the first until
 * another is chosen.
 *
 * A comment asked for from outside (`reveal`) is scrolled to and marked for a
 * moment once it is read in, and the input then writes in its thread.
 *
 * Escape anywhere in it, or its close button, closes it (`onClose`).
 */
export function BoardCommentDrawer({
  sessionId,
  path,
  board,
  item,
  threads,
  reveal,
  restored,
  onClose,
}: {
  sessionId: SessionId;
  path: string;
  board: Board;
  item: BoardItem;
  /** Every thread of the board, in the server's order. */
  threads: readonly SessionCommentThreadEntry[];
  /** What the drawer was last opened on, with the comment asked for, if any. */
  reveal: CommentReveal | null;
  /** Whether it is open as it was left, not because the person just opened it. */
  restored: boolean;
  onClose: () => void;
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
  const name = itemName(board, item) ?? item.id;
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

  return (
    <section
      data-testid="board-comment-drawer"
      aria-label={`Comments on ${name}`}
      className="flex max-h-[50%] min-h-0 shrink-0 flex-col border-t border-border-strong bg-surface"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="flex shrink-0 items-center gap-2 px-3 pt-2">
        <h3 className="flex min-w-0 flex-1 items-center gap-1.5 text-secondary text-fg">
          {/* Raised a little: the bubble's tail weighs it down beside the name. */}
          <ThreadIcon className="delta-board-thread-icon delta-board-thread-open h-5 w-5 shrink-0 -translate-y-0.5" />
          <span className="min-w-0 truncate">
            <span className="sr-only">{item.kind === 'node' ? 'Node' : 'Arrow'}</span>{' '}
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
          <CrossIcon className="h-4 w-4" />
        </button>
      </header>
      <div
        ref={scroller}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1"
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
      <CommentReply
        key={key}
        sessionId={sessionId}
        path={path}
        item={item}
        threadId={chosenId}
        focus={!restored}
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
 * arrives, a comment sent, a thread read in — while the reader is at the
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
