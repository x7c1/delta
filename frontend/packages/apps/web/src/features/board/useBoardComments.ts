import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSessionDiscussionsQuery } from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { Board, SessionDiscussionEntry } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { commentBadges, itemName, type CommentBadge } from './comments';
import type { BoardItem } from './items';
import { keepsReplyAbout } from './keptReplies';
import { keepView, keptView } from './keptViews';
import { useCommentsRequestStore, type CommentPlace } from './openBoardComments';

/** A node, edge, lane or group to bring into view; each new object brings it again. */
export interface CommentReveal {
  item: BoardItem;
  /** The comment on it to scroll the drawer to, if one was asked for. */
  comment: CommentPlace | null;
  /** Whether it is only moved into view, at the zoom the reader has. */
  keepZoom: boolean;
}

/** The comments of the board the pane shows, and the drawer open on them. */
export interface BoardComments {
  /** The board's discussions, in the server's order; empty while none are read. */
  discussions: SessionDiscussionEntry[];
  /** The badge of each item with discussions, by `itemKey`. */
  badges: ReadonlyMap<string, CommentBadge>;
  /** What the drawer is open on, while the board has it; or `null`. */
  shown: BoardItem | null;
  /**
   * What the drawer is open on when the board no longer has it but a comment
   * typed about it is not sent yet; or `null`. The drawer stays on it so the
   * text can be copied, and offers no send.
   */
  gone: BoardItem | null;
  /** What to bring into view: what the drawer was last opened on. */
  reveal: CommentReveal | null;
  /** Whether the drawer is open as the reader left it on an earlier visit. */
  restored: boolean;
  /**
   * Each new object asks for the focus in the drawer's input; `null` when the
   * drawer was opened without taking it.
   */
  focus: object | null;
  /**
   * Open the drawer on a node, an edge, a lane or a group, with the focus in its
   * input unless `focus` is false.
   */
  open: (item: BoardItem, options?: { focus: boolean }) => void;
  /** Close the drawer. */
  close: () => void;
  /**
   * The height the reader gave the drawer on this board, px, whatever it is
   * open on; `null` until they give it one, and it then has its own.
   */
  height: number | null;
  resize: (height: number | null) => void;
}

interface DrawerState {
  /** The board the drawer belongs to; another board starts with its own. */
  key: string;
  item: BoardItem | null;
  reveal: CommentReveal | null;
  restored: boolean;
  focus: object | null;
  height: number | null;
}

/**
 * The discussions of the board at `path` in `sessionId`, whose newest
 * version is `board`, with their badges, and what the comment
 * drawer is open on. The discussions are read through TanStack Query and
 * refetch on every `board_comments_changed` event, whichever session or board it names (see
 * `applySessionEvent`), so a comment written by the agent or in another pane
 * appears without a reload. The drawer closes by itself when what it is about
 * leaves the board, unless a comment typed about it is not sent (see
 * `keptReplies`): it then stays open on it (`gone`). Each board starts with it
 * as the reader left it there (see `keptViews`). A request made outside the
 * pane (`openBoardComments`) for this board opens it too.
 */
export function useBoardComments(
  sessionId: SessionId,
  path: string | null,
  board: Board | undefined,
): BoardComments {
  const client = useApiClient();
  const query = useSessionDiscussionsQuery(client, sessionId, path);
  const key = `${sessionId}\u0000${path ?? ''}`;
  const left = (): DrawerState => {
    const kept = path === null ? null : keptView(sessionId, path);
    const item = kept?.comments ?? null;
    const height = kept?.commentsHeight ?? null;
    return { key, item, reveal: null, restored: item !== null, focus: null, height };
  };
  const [drawer, setDrawer] = useState(left);
  if (drawer.key !== key) {
    setDrawer(left());
  }
  const change = useCallback(
    (item: BoardItem | null, reveal: CommentReveal | null, focus: object | null) => {
      setDrawer((drawer) => ({ ...drawer, key, item, reveal, restored: false, focus }));
      if (path !== null) {
        keepView(sessionId, path, { comments: item });
      }
    },
    [key, sessionId, path],
  );
  const discussions = useMemo(() => query.data?.discussions ?? [], [query.data]);
  const badges = useMemo(() => commentBadges(discussions), [discussions]);
  const open = useCallback(
    (item: BoardItem, { focus }: { focus: boolean } = { focus: true }) =>
      change(item, { item, comment: null, keepZoom: true }, focus ? {} : null),
    [change],
  );
  const close = useCallback(() => change(null, null, null), [change]);
  const resize = useCallback(
    (height: number | null) => {
      setDrawer((drawer) => ({ ...drawer, height }));
      if (path !== null) {
        keepView(sessionId, path, { commentsHeight: height });
      }
    },
    [sessionId, path],
  );
  const request = useCommentsRequestStore((state) => state.request);
  useEffect(() => {
    if (request !== null && request.sessionId === sessionId && request.path === path) {
      const { item, comment } = request;
      change(item, { item, comment, keepZoom: false }, {});
      useCommentsRequestStore.setState({ request: null });
    }
  }, [request, sessionId, path, change]);
  const item = drawer.key === key ? drawer.item : null;
  const onBoard = item !== null && board !== undefined && itemName(board, item) !== null;
  const shown = onBoard ? item : null;
  const gone =
    !onBoard &&
    item !== null &&
    board !== undefined &&
    path !== null &&
    keepsReplyAbout(sessionId, path, item)
      ? item
      : null;
  const reveal = shown === null ? null : drawer.reveal;
  const { restored, focus, height } = drawer;
  return { discussions, badges, shown, gone, reveal, restored, focus, open, close, height, resize };
}
