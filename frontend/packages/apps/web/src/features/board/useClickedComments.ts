import { useCallback, useEffect, useRef } from 'react';
import type { Board } from '@delta/wire-gen';
import { itemName } from './comments';
import { sameItem, type BoardItem } from './items';
import type { BoardComments } from './useBoardComments';
import type { BoardEditor } from './useBoardEditor';

/** What of a mouse event says which click of a run it is: 1 for the first, 2 for a double-click's second. */
export type Click = Pick<MouseEvent, 'detail'>;

/** What the clicks on the drawing do. */
export interface DrawingClicks {
  /**
   * A click on a node, an edge, or a lane's or a group's name selects it and opens
   * its comments; one on empty space (`null`) clears the selection, which closes
   * the drawer.
   */
  click: (item: BoardItem | null, event: Click) => void;
  /**
   * Whether a double-click that ended on `item`, or on empty space (`null`), acts on
   * it: it began there too, and on an item that was already selected.
   */
  takesDoubleClick: (item: BoardItem | null) => boolean;
}

/**
 * Keeps the comment drawer and the selection on the same item, and returns what
 * the clicks on the drawing do.
 *
 * Whichever changes, the other follows. A drawer opened on something else (by
 * a badge, by a link in the conversation, or as the reader left it) selects
 * that; a selection that goes elsewhere (to a new node, say, or to nothing)
 * closes the drawer. The person closing the drawer clears the selection (see
 * `CommentedBoard`), so the two begin and end together.
 *
 * The drawer opens at once, which may move the drawing under a pointer that is
 * still double-clicking. So a double-click counts where it began: its second click
 * does nothing to anything else, and it edits only what was selected before it.
 */
export function useClickedComments(
  { selected, select }: Pick<BoardEditor, 'selected' | 'select'>,
  { shown, open }: Pick<BoardComments, 'shown' | 'open'>,
  close: () => void,
  board: Board,
): DrawingClicks {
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
    if (shown === null || sameItem(selected, shown)) {
      return;
    }
    if (opened) {
      select(shown);
    } else {
      close();
    }
  }, [shown, selected, select, close]);

  // Where the latest first click was, and whether that was selected before it.
  const first = useRef<{ item: BoardItem | null; wasSelected: boolean } | null>(null);
  const click = useCallback(
    (item: BoardItem | null, { detail }: Click) => {
      const second = detail > 0 && detail % 2 === 0;
      if (!second) {
        first.current = { item, wasSelected: item !== null && sameItem(selected, item) };
      } else if (first.current !== null && !sameItem(first.current.item, item)) {
        return;
      }
      select(item);
      // A draft has no comments, and what the drawer is on needs no opening.
      if (item !== null && itemName(board, item) !== null && !sameItem(shown, item)) {
        open(item, { focus: false });
      }
    },
    [selected, select, board, shown, open],
  );
  const takesDoubleClick = useCallback((item: BoardItem | null) => {
    const began = first.current;
    if (item === null) {
      return began === null || began.item === null;
    }
    return began !== null && began.wasSelected && sameItem(began.item, item);
  }, []);
  return { click, takesDoubleClick };
}
