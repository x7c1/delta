import { createContext } from 'react';
import type { BoardEdit, BoardItem } from './items';
import type { Click } from './useClickedComments';

/**
 * What the nodes, edges, lanes and groups drawn on a board reach of its editor (see
 * `useBoardEditor`): a context rather than node or edge data, so what React
 * Flow holds need not change when the callbacks do.
 */
export interface EditActions {
  /** Close the open input with its text, or `null` when cancelled. */
  finishEdit: (value: string | null) => void;
  /** Select an item as a click on it does, which opens its comments too. */
  select: (item: BoardItem | null, event: Click) => void;
  /** Open an input as a double-click does: only on what was already selected. */
  editByDoubleClick: (edit: BoardEdit) => void;
  /** Open the comment drawer on a node, an edge, a lane or a group (see `BoardCommentDrawer`). */
  openComments: (item: BoardItem) => void;
  /** Close the comment drawer, and clear the selection. */
  closeComments: () => void;
}

export const EditActionsContext = createContext<EditActions>({
  finishEdit: () => {},
  select: () => {},
  editByDoubleClick: () => {},
  openComments: () => {},
  closeComments: () => {},
});
