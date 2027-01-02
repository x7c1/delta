import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { SessionId } from '@delta/model';
import type { BoardEntry, BoardResponse } from '@delta/wire-gen';
import { useDeleteSessionBoardMutation } from '@delta/api-client';
import { ChevronsRightIcon, Panel } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { RegionFrame } from '../../reporting/RegionFrame';
import { RegionNotice } from '../../reporting/RegionNotice';
import { useNavStore } from '../../store/navStore';
import { isLetterKey } from '../../undoKeys';
import { BoardCommentDrawer } from './BoardCommentDrawer';
import { BoardTabs } from './BoardTabs';
import { DeleteBoardDialog } from './DeleteBoardDialog';
import { BoardView, isTextField, type DrawnComments } from './BoardView';
import { isPersonRevision } from './personRevisions';
import { keepView, keptView, type BoardViewport } from './keptViews';
import { useBoardComments } from './useBoardComments';
import { useClickedComments } from './useClickedComments';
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
 * `CommentedBoard` is keyed per session and path, so each board gets a view of
 * its own: fitted when first shown, and keeping the reader's pan and zoom
 * across its later layouts, and when they come back to it (see `keptViews`).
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
 * The board at `path` with its comment drawer: everything that displays what
 * the board says, so that all of it is inside the drawing's own frame. Keyed by
 * the pane per session and path.
 */
function CommentedBoard({
  sessionId,
  path,
  response,
  editor,
  fontFamily,
}: {
  sessionId: SessionId;
  path: string;
  response: BoardResponse;
  editor: BoardEditor;
  fontFamily: string;
}) {
  const comments = useBoardComments(sessionId, path, response.board);
  const container = useRef<HTMLDivElement>(null);
  const { open: openComments, close: closeDrawer, badges, shown, reveal, restored } = comments;
  // What the drawer is on: an item of the board, or one removed while a
  // comment about it was being written.
  const drawerItem = shown ?? comments.gone;
  // Closing the drawer takes the focus with it when it was in it: the drawing
  // takes it back, so its keys work at once.
  const closeComments = useCallback(() => {
    const drawer = container.current?.querySelector('[data-testid="board-comment-drawer"]');
    const active = document.activeElement;
    closeDrawer();
    if (drawer?.contains(active) === true || active === document.body || active === null) {
      container.current?.querySelector<HTMLElement>('[data-testid="board-view"]')?.focus({
        preventScroll: true,
      });
    }
  }, [closeDrawer]);
  const { click: clickItem, takesDoubleClick } = useClickedComments(
    editor,
    comments,
    closeComments,
    response.board,
  );
  // A click on empty space closes the drawer by clearing the selection; once the
  // drawer's item is gone there is no selection to clear, so close it here.
  const gone = comments.gone !== null;
  const click = useCallback<typeof clickItem>(
    (item, event) => {
      clickItem(item, event);
      if (item === null && gone) {
        closeComments();
      }
    },
    [clickItem, gone, closeComments],
  );
  // Closed by the person, it takes the selection with it. Both at once, so the
  // drawing is never seen with one of the two.
  const { select } = editor;
  const dismissComments = useCallback(() => {
    select(null);
    closeComments();
  }, [select, closeComments]);
  const drawn = useMemo(
    () => ({
      badges,
      shown,
      reveal,
      restored,
      click,
      takesDoubleClick,
      open: openComments,
      close: dismissComments,
    }),
    [badges, shown, reveal, restored, click, takesDoubleClick, openComments, dismissComments],
  );
  return (
    <div
      ref={container}
      className="flex h-full flex-col"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && drawerItem !== null && !isTextField(event.target)) {
          dismissComments();
        }
      }}
    >
      {/* Only keys pressed here undo and redo board edits: an undo from the
          comment drawer would change what the person is not looking at. */}
      <div
        className="min-h-0 flex-1"
        onKeyDown={(event) => {
          const asked = historyKey(event);
          if (asked !== null) {
            event.preventDefault();
            editor[asked]();
          }
        }}
      >
        <LaidOutBoard
          sessionId={sessionId}
          path={path}
          response={response}
          editor={editor}
          comments={drawn}
          fontFamily={fontFamily}
        />
      </div>
      {drawerItem !== null && (
        <BoardCommentDrawer
          sessionId={sessionId}
          path={path}
          board={response.board}
          item={drawerItem}
          gone={shown === null}
          discussions={comments.discussions}
          reveal={reveal}
          focus={comments.focus}
          onClose={dismissComments}
          height={comments.height}
          onResize={comments.resize}
        />
      )}
    </div>
  );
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
 * Under the drawing, the comment drawer opens on the node, edge, lane or group
 * selected by a click, or whose badge was clicked (see `BoardCommentDrawer`), and
 * is never on anything but the selection (see `useClickedComments`). Closing it
 * clears the selection, and gives the drawing back the focus.
 *
 * A board that cannot be drawn takes down only the drawing and its drawer: the
 * tabs stay, to choose another from.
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
  const pane = useRef<HTMLDivElement>(null);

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

  // Floats over the drawing (see `BOARD_TOP_ROOM`), which takes the pointer
  // between the tabs and the close button.
  const top = (
    <div className="absolute inset-x-0 top-0 flex min-w-0 items-start gap-2 py-overlay-inset pr-2 pl-[calc(var(--delta-overlay-inset)-1px)]">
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
          className="flex h-[38px] min-w-0 items-center truncate text-secondary font-medium text-fg"
        >
          Board
        </h2>
      )}
      <button
        type="button"
        onClick={() => setBoardOpen(false)}
        aria-label="Close board"
        title="Close board"
        // As far from the pane's corner as the terminal's, which may be beside it.
        className="pointer-events-auto mt-[calc(0.5rem-var(--delta-overlay-inset))] ml-auto shrink-0 rounded-sm bg-surface/60 p-1 text-fg-muted opacity-60 transition hover:bg-surface-elevated-hover hover:text-fg hover:opacity-100 focus-visible:opacity-100"
      >
        <ChevronsRightIcon size={12} />
      </button>
    </div>
  );

  const boardKey = `${sessionId}\u0000${selectedPath}`;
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
      // A frame of its own: the choice of board is remembered, so one that
      // cannot be drawn must leave the tabs to choose another from. A new
      // revision of the board may be one that can.
      <RegionFrame
        name="region.board-drawing"
        details={{ path: selectedPath }}
        resetKey={`${boardKey}\u0000${board.data.revision}`}
        loading={null}
        // The open comments are remembered too, and may be what crashed: tried
        // again, the board is drawn with them closed.
        onCrash={() => keepView(sessionId, selectedPath, { comments: null })}
        crashed={(crash) => <RegionNotice part="This board" crash={crash} />}
      >
        <CommentedBoard
          key={boardKey}
          sessionId={sessionId}
          path={selectedPath}
          response={board.data}
          editor={editor}
          fontFamily={fontFamily}
        />
      </RegionFrame>
    );
  }

  return (
    <Panel className="border-l border-border-default" overlay={top}>
      <div ref={pane} data-testid="board-pane" className="flex h-full flex-col">
        <div className="min-h-0 flex-1">{body}</div>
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
