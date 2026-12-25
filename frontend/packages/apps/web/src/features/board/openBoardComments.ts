import { create } from 'zustand';
import type { SessionId } from '@delta/model';
import { useNavStore } from '../../store/navStore';
import type { CommentItem } from './comments';
import { chooseBoard } from './useSessionBoard';

/** One comment: its thread, and its place in it from 0. */
export interface CommentPlace {
  threadId: string;
  index: number;
}

/** A node or edge whose threads something outside the board pane asked for. */
export interface CommentsRequest {
  sessionId: SessionId;
  path: string;
  item: CommentItem;
  /** The comment to scroll to, or `null` for none in particular. */
  comment: CommentPlace | null;
}

/**
 * The request the board pane has not taken yet, or `null`. Kept outside the
 * pane because the pane may not be there when it is made: the pane it opens
 * takes it once it shows the board (see `useBoardComments`).
 */
export const useCommentsRequestStore = create<{
  request: CommentsRequest | null;
}>()(() => ({ request: null }));

/**
 * Open the board pane of `sessionId`, the focused session, on the board at
 * `path`, with the comment drawer open on `item` and `item` in view, scrolled
 * to `comment` when given. A node or edge no longer on the board leaves the board shown with no drawer.
 */
export function openBoardComments(
  sessionId: SessionId,
  path: string,
  item: CommentItem,
  comment: CommentPlace | null = null,
): void {
  chooseBoard(sessionId, path);
  useNavStore.getState().setBoardOpen(true);
  useCommentsRequestStore.setState({ request: { sessionId, path, item, comment } });
}
