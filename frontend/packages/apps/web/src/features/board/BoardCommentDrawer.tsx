import { useState } from 'react';
import type { SessionId } from '@delta/model';
import type { Board, SessionCommentThreadEntry } from '@delta/wire-gen';
import { CrossIcon, ThreadIcon } from './BoardIcons';
import { CommentReply } from './CommentReply';
import { CommentThreadView } from './CommentThreadView';
import { isAbout, itemKey, itemName } from './comments';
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
 * Escape anywhere in it, or its close button, closes it (`onClose`).
 */
export function BoardCommentDrawer({
  sessionId,
  path,
  board,
  item,
  threads,
  onClose,
}: {
  sessionId: SessionId;
  path: string;
  board: Board;
  item: BoardItem;
  /** Every thread of the board, in the server's order. */
  threads: readonly SessionCommentThreadEntry[];
  onClose: () => void;
}) {
  const about = threads.filter((entry) => isAbout(entry, item));
  const [chosen, setChosen] = useState<{ key: string; id: string } | null>(null);
  const key = itemKey(item);
  const chosenId =
    chosen !== null && chosen.key === key && about.some((entry) => entry.id === chosen.id)
      ? chosen.id
      : (about[0]?.id ?? null);
  const name = itemName(board, item) ?? item.id;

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
          <ThreadIcon className="delta-board-thread-icon delta-board-thread-open h-4 w-4 shrink-0" />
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
          className="shrink-0 rounded-sm p-1 text-fg-muted transition-colors hover:bg-surface-elevated-hover hover:text-fg"
        >
          <CrossIcon className="h-4 w-4" />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1.5 py-1">
        {about.length === 0 ? (
          <p className="px-1.5 text-caption text-fg-subtle">
            No comments yet. Write one below; the agent is notified and answers here.
          </p>
        ) : (
          about.map((entry) => (
            <CommentThreadView
              key={entry.id}
              sessionId={sessionId}
              path={path}
              entry={entry}
              chosen={entry.id === chosenId}
              onChoose={about.length > 1 ? () => setChosen({ key, id: entry.id }) : null}
            />
          ))
        )}
      </div>
      <CommentReply
        key={key}
        sessionId={sessionId}
        path={path}
        item={item}
        threadId={chosenId}
        onEscape={onClose}
      />
    </section>
  );
}
