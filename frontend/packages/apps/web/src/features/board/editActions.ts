import { createContext } from 'react';
import type { CommentItem } from './comments';
import type { BoardEdit, BoardItem } from './items';

/**
 * What the nodes, edges and lanes drawn on a board reach of its editor (see
 * `useBoardEditor`): a context rather than node or edge data, so what React
 * Flow holds need not change when the callbacks do.
 */
export interface EditActions {
  /** Close the open input with its text, or `null` when cancelled. */
  finishEdit: (value: string | null) => void;
  select: (item: BoardItem | null) => void;
  startEdit: (edit: BoardEdit) => void;
  /** Open the comment drawer on a node or an edge (see `BoardCommentDrawer`). */
  openComments: (item: CommentItem) => void;
  /** Close the comment drawer. */
  closeComments: () => void;
}

export const EditActionsContext = createContext<EditActions>({
  finishEdit: () => {},
  select: () => {},
  startEdit: () => {},
  openComments: () => {},
  closeComments: () => {},
});
