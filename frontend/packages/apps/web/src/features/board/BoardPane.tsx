import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { SessionId } from '@delta/model';
import type { BoardEntry, BoardResponse } from '@delta/wire-gen';
import { useDeleteSessionBoardMutation } from '@delta/api-client';
import { Panel } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { useNavStore } from '../../store/navStore';
import { isLetterKey } from '../../undoKeys';
import { BoardCommentDrawer } from './BoardCommentDrawer';
import { BoardTabs } from './BoardTabs';
import { DeleteBoardDialog } from './DeleteBoardDialog';
import { BoardView, isTextField, type DrawnComments } from './BoardView';
import { isPersonRevision } from './personRevisions';
import { keepView, keptView, type BoardViewport } from './keptViews';
import { useBoardComments } from './useBoardComments';
import { useBoardEditor, type BoardEditor } from './useBoardEditor';
import { useBoardLayout } from './useBoardLayout';
import { useSessionBoard } from './useSessionBoard';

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

/** Why something the person asked of the board was refused, until dismissed. */
function ErrorBar({
  children,
  testId,
  onDismiss,
}: {
  children: ReactNode;
  testId: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className="flex shrink-0 items-start gap-2 border-t border-border-default bg-danger/5 px-3 py-1.5 text-caption text-danger"
    >
      <p className="min-w-0 flex-1 break-words">{children}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        title="Dismiss"
        className="shrink-0 rounded-sm px-1 leading-none hover:bg-danger/10"
      >
        ×
      </button>
    </div>
  );
}

/**
 * The board at `path`, laid out with the draft `editor` holds and drawn.
 * Keyed by the pane per session and path, so each board gets a view of its
 * own: fitted when first shown, and keeping the reader's pan and zoom across
 * its later layouts, and when they come back to it (see `keptViews`).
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
  const [viewport] = useState(() => keptView(sessionId, path).viewport);
  const onViewport = useCallback(
    (moved: BoardViewport) => keepView(sessionId, path, { viewport: moved }),
    [sessionId, path],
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
      initialViewport={viewport}
      onViewport={onViewport}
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
 * node by node (see `BoardView`) and retitle from their tabs, undoing and
 * redoing their own edits with the keys `historyKey` reads while the drawing
 * has the focus (not the comment drawer). The header lists the session's
 * boards as tabs (see `BoardTabs`) and closes the pane; the body draws the
 * board as Delta lays it out, with its editing tools (see `DrawingTools`), or
 * says why there is nothing to draw, and says why a change was refused.
 *
 * A tab's `×` deletes its board's file once the person confirms it (see
 * `DeleteBoardDialog`); the deletion is not an edit, so undo does not bring
 * it back. Deleting the board shown shows its right neighbour, or its left
 * one when it was the last tab.
 *
 * Under the drawing, the comment drawer opens on the node, edge or lane whose
 * thread button or badge was clicked (see `BoardCommentDrawer`). A badge
 * leaves the selection as it was, so reading a thread brings up no toolbar;
 * Escape, in the drawer or on the drawing, closes it and gives the drawing
 * back the focus.
 */
export function BoardPane({ sessionId }: { sessionId: SessionId }) {
  const setBoardOpen = useNavStore((state) => state.setBoardOpen);
  const { list, boards, selectedPath, choose, board } =
    useSessionBoard(sessionId);
  // Nodes are measured in the font the pane renders in, which it inherits.
  const [fontFamily] = useState(
    () => getComputedStyle(document.body).fontFamily || 'sans-serif',
  );
  const editor = useBoardEditor(sessionId, selectedPath, board.data?.board, () => {
    void board.refetch();
  });
  const editable = selectedPath !== null && !board.isError && board.data !== undefined;
  const comments = useBoardComments(sessionId, selectedPath, board.data?.board);
  const pane = useRef<HTMLDivElement>(null);
  const { open: openComments, close: closeDrawer, badges, shown, reveal } = comments;
  // Closing the drawer takes the focus with it when it was in it: the drawing
  // takes it back, so its keys work at once.
  const closeComments = useCallback(() => {
    const container = pane.current;
    const drawer = container?.querySelector('[data-testid="board-comment-drawer"]');
    const active = document.activeElement;
    closeDrawer();
    if (drawer?.contains(active) === true || active === document.body || active === null) {
      container?.querySelector<HTMLElement>('[data-testid="board-view"]')?.focus({
        preventScroll: true,
      });
    }
  }, [closeDrawer]);
  const drawn = useMemo(
    () => ({ badges, shown, reveal, open: openComments, close: closeComments }),
    [badges, shown, reveal, openComments, closeComments],
  );

  const client = useApiClient();
  const deleteBoard = useDeleteSessionBoardMutation(client, sessionId);
  const [deleting, setDeleting] = useState<BoardEntry | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // The board shown moves to the deleted one's right neighbour (its left
  // one when it was last) as the delete is sent, so the pane never falls
  // back to the first board in between; a refused delete moves it back.
  const confirmDelete = () => {
    if (deleting === null) {
      return;
    }
    const { path } = deleting;
    setDeleting(null);
    setDeleteError(null);
    const wasShown = path === selectedPath;
    if (wasShown) {
      const at = boards.findIndex((entry) => entry.path === path);
      const neighbour = boards[at + 1] ?? boards[at - 1];
      if (neighbour !== undefined) {
        choose(neighbour.path);
      }
    }
    deleteBoard.mutate(path, {
      onError: (error) => {
        if (wasShown) {
          choose(path);
        }
        setDeleteError(`Could not delete ${path}: ${error.message}`);
      },
    });
  };

  // When a tab's title edit ends, the drawing takes the focus, so the keys
  // that undo and redo work at once.
  const retitle = (path: string, title: string | null) => {
    if (title !== null) {
      editor.retitle(path, title);
    }
    pane.current?.querySelector<HTMLElement>('[data-testid="board-view"]')?.focus({
      preventScroll: true,
    });
  };

  const header = (
    <div className="flex min-w-0 items-center gap-2">
      {selectedPath !== null ? (
        <BoardTabs
          boards={boards}
          selectedPath={selectedPath}
          onChoose={choose}
          onRetitle={editable ? retitle : undefined}
          onDelete={setDeleting}
        />
      ) : (
        <h2
          data-testid="board-title"
          className="min-w-0 flex-1 truncate text-secondary font-medium text-fg"
        >
          Board
        </h2>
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
            reveal={reveal}
            restored={comments.restored}
            onClose={closeComments}
            height={comments.height}
            onResize={comments.resize}
          />
        )}
        {editor.error !== null && (
          <ErrorBar testId="board-edit-error" onDismiss={editor.dismissError}>
            {editor.error}
          </ErrorBar>
        )}
        {deleteError !== null && (
          <ErrorBar testId="board-delete-error" onDismiss={() => setDeleteError(null)}>
            {deleteError}
          </ErrorBar>
        )}
        {list.data?.truncated === true && (
          <p className="shrink-0 border-t border-border-default px-3 py-1.5 text-caption text-fg-subtle">
            The working directory is too large to search fully, so some boards
            may be missing.
          </p>
        )}
      </div>
      <DeleteBoardDialog
        entry={deleting}
        onCancel={() => setDeleting(null)}
        onConfirm={confirmDelete}
      />
    </Panel>
  );
}
