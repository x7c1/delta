import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { SessionId } from '@delta/model';
import type { BoardEntry, BoardResponse } from '@delta/wire-gen';
import { Panel } from '@delta/ui-kit';
import { useNavStore } from '../../store/navStore';
import { isLetterKey } from '../../undoKeys';
import { BoardCommentDrawer } from './BoardCommentDrawer';
import { BoardView, isTextField, type DrawnComments } from './BoardView';
import { isPersonRevision } from './personRevisions';
import { useBoardComments } from './useBoardComments';
import { useBoardEditor, type BoardEditor, type BoardItem } from './useBoardEditor';
import { useBoardLayout } from './useBoardLayout';
import { useSessionBoard } from './useSessionBoard';

/**
 * The name a board goes by in the pane: its title, with its path beside it
 * when another listed board has the same title, or just its path when the
 * file cannot be read (and so has no title).
 */
export function boardName(entry: BoardEntry, entries: BoardEntry[]): string {
  if (entry.state === 'unreadable') {
    return entry.path;
  }
  const shared = entries.some(
    (other) =>
      other !== entry &&
      other.state === 'readable' &&
      other.title === entry.title,
  );
  return shared ? `${entry.title} (${entry.path})` : entry.title;
}

/** A line of text in the pane's body, for the states with no diagram. */
function Note({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div
      data-testid={testId}
      className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center text-secondary text-fg-muted"
    >
      {children}
    </div>
  );
}

/**
 * The board at `path`, laid out with the draft `editor` holds and drawn.
 * Keyed by the pane per session and path, so each board gets a view of its
 * own: fitted when first shown, and keeping the reader's pan and zoom across
 * its later layouts.
 */
function LaidOutBoard({
  sessionId,
  path,
  response,
  editor,
  comments,
  fontFamily,
}: {
  sessionId: SessionId;
  path: string;
  response: BoardResponse;
  editor: BoardEditor;
  comments: DrawnComments;
  fontFamily: string;
}) {
  const state = useBoardLayout(
    sessionId,
    path,
    response.board,
    response.revision,
    editor.draft,
    fontFamily,
  );
  if (state.status === 'failed') {
    return (
      <Note testId="board-error">
        <p>Could not lay out {path}.</p>
        <p className="text-caption">{state.message}</p>
      </Note>
    );
  }
  if (state.status === 'pending') {
    return <Note testId="board-loading">Laying out the board…</Note>;
  }
  return (
    <BoardView
      placed={state.placed}
      editor={editor}
      writtenByPerson={(revision) => isPersonRevision(sessionId, path, revision)}
      comments={comments}
    />
  );
}

/**
 * Which of undo and redo a key press asks for, if either: Ctrl+Z (Cmd+Z on a
 * Mac) undoes, Ctrl+Shift+Z (Cmd+Shift+Z) and Ctrl+Y redo. Z and Y are read
 * as the text fields' undo reads Z (`isLetterKey`), so a layout without a
 * Latin Z or Y uses the keys in their QWERTY positions. A key typed in a
 * field is the field's own (its text's undo).
 */
function historyKey(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (isTextField(event.target) || event.altKey || !(event.ctrlKey || event.metaKey)) {
    return null;
  }
  if (isLetterKey(event, 'z')) {
    return event.shiftKey ? 'redo' : 'undo';
  }
  return isLetterKey(event, 'y') && event.ctrlKey && !event.shiftKey ? 'redo' : null;
}

/**
 * The board pane: the focused session's boards, which the person can edit
 * node by node (see `BoardView`), undoing and redoing their own edits with
 * the keys `historyKey` reads while the drawing has the focus (not the
 * comment drawer). The header names the board shown — with a picker when the
 * session has more than one — adds a node to it, and closes the pane; the
 * body draws the board as Delta lays it out, or says why there is nothing to
 * draw, and says why a change was refused.
 *
 * Under the drawing, the comment drawer opens on the node or edge whose
 * **Comment** action or badge was clicked (see `BoardCommentDrawer`), which
 * it selects; Escape, in the drawer or on the drawing, closes it and gives
 * the drawing back the focus.
 */
export function BoardPane({ sessionId }: { sessionId: SessionId }) {
  const setBoardOpen = useNavStore((state) => state.setBoardOpen);
  const { list, boards, selectedPath, choose, board } =
    useSessionBoard(sessionId);
  // Nodes are measured in the font the pane renders in, which it inherits.
  const [fontFamily] = useState(
    () => getComputedStyle(document.body).fontFamily || 'sans-serif',
  );
  const selected = boards.find((entry) => entry.path === selectedPath);
  const editor = useBoardEditor(sessionId, selectedPath, board.data?.board, () => {
    void board.refetch();
  });
  const editable = selectedPath !== null && !board.isError && board.data !== undefined;
  const comments = useBoardComments(sessionId, selectedPath, board.data?.board);
  const pane = useRef<HTMLDivElement>(null);
  const { select } = editor;
  const { open: openDrawer, close: closeDrawer, badges, shown } = comments;
  const openComments = useCallback(
    (item: BoardItem) => {
      select(item);
      openDrawer(item);
    },
    [select, openDrawer],
  );
  const drawn = useMemo(
    () => ({ badges, shown, open: openComments }),
    [badges, shown, openComments],
  );
  // Closing the drawer takes the focus with it when it was in it: the drawing
  // takes it back, so its keys work at once.
  const closeComments = () => {
    const container = pane.current;
    const drawer = container?.querySelector('[data-testid="board-comment-drawer"]');
    const active = document.activeElement;
    closeDrawer();
    if (drawer?.contains(active) === true || active === document.body || active === null) {
      container?.querySelector<HTMLElement>('[data-testid="board-view"]')?.focus({
        preventScroll: true,
      });
    }
  };

  const header = (
    <div className="flex min-w-0 items-center gap-2">
      {boards.length > 1 && selectedPath !== null ? (
        <select
          value={selectedPath}
          onChange={(event) => choose(event.target.value)}
          aria-label="Board"
          data-testid="board-picker"
          className="min-w-0 flex-1 truncate rounded-sm border border-border-default bg-surface px-2 py-1 text-secondary text-fg focus:border-accent-hover focus:outline-hidden"
        >
          {boards.map((entry) => (
            <option key={entry.path} value={entry.path}>
              {boardName(entry, boards)}
            </option>
          ))}
        </select>
      ) : (
        <h2
          data-testid="board-title"
          className="min-w-0 flex-1 truncate text-secondary font-medium text-fg"
        >
          {selected === undefined ? 'Board' : boardName(selected, boards)}
        </h2>
      )}
      {editable && (
        <button
          type="button"
          onClick={() => editor.addNode(null)}
          title="Add a node (or double-click empty space)"
          data-testid="board-add-node"
          className="shrink-0 rounded-sm px-1.5 py-0.5 text-caption text-fg-muted transition-colors hover:bg-surface-elevated-hover hover:text-fg"
        >
          Add node
        </button>
      )}
      <button
        type="button"
        onClick={() => setBoardOpen(false)}
        aria-label="Close board"
        title="Close board"
        className="shrink-0 rounded-sm px-1.5 py-0.5 text-secondary leading-none text-fg-muted transition-colors hover:bg-surface-elevated-hover hover:text-fg"
      >
        »
      </button>
    </div>
  );

  let body: ReactNode;
  if (list.isPending) {
    body = <Note testId="board-loading">Loading the boards…</Note>;
  } else if (list.isError) {
    body = (
      <Note testId="board-error">
        <p>Could not list the boards.</p>
        <p className="text-caption">{list.error.message}</p>
      </Note>
    );
  } else if (selectedPath === null) {
    body = (
      <Note testId="board-empty">
        <p>This session has no board yet.</p>
        <p className="text-caption">
          Ask the agent to draw one. Only Claude sessions can draw boards for
          now.
        </p>
      </Note>
    );
  } else if (board.isError) {
    // The server's own message says what is wrong with the file.
    body = (
      <Note testId="board-error">
        <p className="font-mono text-caption text-fg">{selectedPath}</p>
        <p>{board.error.message}</p>
      </Note>
    );
  } else if (board.data === undefined) {
    body = <Note testId="board-loading">Loading the board…</Note>;
  } else {
    body = (
      <LaidOutBoard
        key={`${sessionId}\u0000${selectedPath}`}
        sessionId={sessionId}
        path={selectedPath}
        response={board.data}
        editor={editor}
        comments={drawn}
        fontFamily={fontFamily}
      />
    );
  }

  return (
    <Panel className="border-l border-border-default" header={header}>
      <div
        ref={pane}
        data-testid="board-pane"
        className="flex h-full flex-col"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && shown !== null && !isTextField(event.target)) {
            closeComments();
          }
        }}
      >
        {/* Only keys pressed in the body undo and redo board edits: the
            comment drawer and the error below it are not the drawing, and an
            undo from there would change what the person is not looking at. */}
        <div
          className="min-h-0 flex-1"
          onKeyDown={(event) => {
            const asked = editable ? historyKey(event) : null;
            if (asked !== null) {
              event.preventDefault();
              editor[asked]();
            }
          }}
        >
          {body}
        </div>
        {editable && shown !== null && board.data !== undefined && selectedPath !== null && (
          <BoardCommentDrawer
            sessionId={sessionId}
            path={selectedPath}
            board={board.data.board}
            item={shown}
            threads={comments.threads}
            onClose={closeComments}
          />
        )}
        {editor.error !== null && (
          <div
            role="alert"
            data-testid="board-edit-error"
            className="flex shrink-0 items-start gap-2 border-t border-border-default bg-danger/5 px-3 py-1.5 text-caption text-danger"
          >
            <p className="min-w-0 flex-1 break-words">{editor.error}</p>
            <button
              type="button"
              onClick={editor.dismissError}
              aria-label="Dismiss"
              title="Dismiss"
              className="shrink-0 rounded-sm px-1 leading-none hover:bg-danger/10"
            >
              ×
            </button>
          </div>
        )}
        {list.data?.truncated === true && (
          <p className="shrink-0 border-t border-border-default px-3 py-1.5 text-caption text-fg-subtle">
            The working directory is too large to search fully, so some boards
            may be missing.
          </p>
        )}
      </div>
    </Panel>
  );
}
