import { useCallback, useEffect, useRef, useState } from 'react';
import type { Board } from '@delta/wire-gen';
import { itemName } from './comments';
import { sameItem, type BoardItem } from './items';
import type { BoardComments } from './useBoardComments';
import type { BoardEditor } from './useBoardEditor';

/**
 * How long after a click the comment drawer opens, ms: long enough for the second
 * click of a double-click, which the drawer would otherwise cover or move the
 * drawing away from, and for the view to have reached what was selected (see
 * `RevealNode`), so that the two movements do not cut each other short.
 */
export const OPEN_DELAY_MS = 300;

/**
 * Keeps the comment drawer and the selection on the same item, and returns what
 * a click on the drawing does: on a node, an edge, or a lane's or a group's name, it
 * selects it and opens its comments; on empty space (`null`), it clears the
 * selection, which closes the drawer.
 *
 * Whichever changes, the other follows. A drawer opened on something else (by
 * a badge, by a link in the conversation, or as the reader left it) selects
 * that; a selection that goes elsewhere (to a new node, say, or to nothing)
 * closes the drawer. Closing the drawer alone leaves the selection, so the
 * drawing can have the room while the toolbar is used.
 *
 * The drawer opens {@link OPEN_DELAY_MS} after the click, and not at all when an
 * input was opened in the meantime: a double-click only edits. Until then, a drawer
 * open on another item stays there, rather than closing and opening again.
 */
export function useClickedComments(
  { selected, editing, select }: Pick<BoardEditor, 'selected' | 'editing' | 'select'>,
  { shown, open }: Pick<BoardComments, 'shown' | 'open'>,
  close: () => void,
  board: Board,
): (item: BoardItem | null) => void {
  // What was clicked, its comments not opened yet; each click is a new object.
  const [clicked, setClicked] = useState<BoardItem | null>(null);
  const waiting =
    clicked !== null && editing === null && sameItem(selected, clicked) ? clicked : null;

  // What a click has just opened: the selection may have been cleared at that moment,
  // and is then not brought back.
  const openedByClick = useRef<BoardItem | null>(null);

  useEffect(() => {
    if (waiting === null) {
      setClicked(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      openedByClick.current = waiting;
      open(waiting, { focus: false });
      setClicked(null);
    }, OPEN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [waiting, open]);

  const lastShown = useRef<BoardItem | null>(null);
  // An effect run again on the same mount (as StrictMode does) starts over: else
  // the drawer left open would read as one whose selection went elsewhere.
  useEffect(
    () => () => {
      lastShown.current = null;
    },
    [],
  );
  useEffect(() => {
    const opened = shown !== null && !sameItem(lastShown.current, shown);
    lastShown.current = shown;
    const byClick = opened && sameItem(openedByClick.current, shown);
    if (opened) {
      // What was clicked before that is not to open over it, nor after it is closed.
      setClicked(null);
      openedByClick.current = null;
    }
    if (shown === null || sameItem(selected, shown)) {
      return;
    }
    if (opened && !byClick) {
      select(shown);
    } else if (waiting === null) {
      close();
    }
  }, [shown, selected, waiting, select, close]);

  return useCallback(
    (item: BoardItem | null) => {
      select(item);
      // A draft has no comments, and what the drawer is on needs no opening.
      const opens = item !== null && itemName(board, item) !== null && !sameItem(shown, item);
      setClicked(opens ? { ...item } : null);
    },
    [select, board, shown],
  );
}
