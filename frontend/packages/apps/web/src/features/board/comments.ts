import type {
  AgentNotice,
  Board,
  CommentTarget,
  SessionDiscussionEntry,
} from '@delta/wire-gen';
import { ApiError } from '@delta/api-client';
import { KIND_NAMES, sameItem, type BoardItem } from './items';

/**
 * How an item's comment badge looks, strongest first: it holds a
 * comment by the agent the person has not read; it awaits the agent's reply;
 * or neither.
 */
export type CommentBadgeState = 'unread' | 'awaiting' | 'read';

/** The comment badge of one item: how many comments, and its look. */
export interface CommentBadge {
  count: number;
  state: CommentBadgeState;
}

/**
 * The badge drawn on an item with no discussion while the comment drawer
 * is open on it, to start one: so the drawing says what is being written
 * about. It goes when the drawer closes.
 */
export const NO_DISCUSSIONS_BADGE: CommentBadge = { count: 0, state: 'read' };

/** The key an item goes by in a map of badges. */
export function itemKey(item: BoardItem): string {
  return `${item.kind}\u0000${item.id}`;
}

/** The node, edge, lane or group a discussion is about. */
export function targetItem(target: CommentTarget): BoardItem {
  switch (target.kind) {
    case 'node':
      return { kind: 'node', id: target.node.id };
    case 'edge':
      return { kind: 'edge', id: target.edge.id };
    case 'lane':
      return { kind: 'lane', id: target.lane.id };
    case 'group':
      return { kind: 'group', id: target.group.id };
  }
}

/** Whether the discussion `entry` is about `item`. */
export function isAbout(entry: SessionDiscussionEntry, item: BoardItem): boolean {
  return sameItem(targetItem(entry.target), item);
}

/**
 * The badge of each item that has discussions the person has not resolved, by
 * {@link itemKey}: the comments of all those discussions, in the strongest
 * state any of them is in. A resolved discussion counts toward no badge.
 */
export function commentBadges(
  discussions: readonly SessionDiscussionEntry[],
): Map<string, CommentBadge> {
  const badges = new Map<string, CommentBadge>();
  for (const entry of discussions) {
    if (entry.resolved) {
      continue;
    }
    const key = itemKey(targetItem(entry.target));
    const state: CommentBadgeState = entry.unread
      ? 'unread'
      : entry.awaiting_reply
        ? 'awaiting'
        : 'read';
    const held = badges.get(key);
    badges.set(key, {
      count: (held?.count ?? 0) + entry.comments,
      state: held === undefined ? state : stronger(held.state, state),
    });
  }
  return badges;
}

const STRENGTH: Record<CommentBadgeState, number> = { unread: 2, awaiting: 1, read: 0 };

function stronger(a: CommentBadgeState, b: CommentBadgeState): CommentBadgeState {
  return STRENGTH[a] >= STRENGTH[b] ? a : b;
}

/**
 * What a badge in `state` with `count` comments says to assistive technology
 * and in its tooltip; with none ({@link NO_DISCUSSIONS_BADGE}), that there are
 * none.
 */
export function badgeLabel({ count, state }: CommentBadge): string {
  if (count === 0) {
    return 'No comments yet';
  }
  const comments = `${count} comment${count === 1 ? '' : 's'}`;
  if (state === 'unread') {
    return `${comments}, with an unread reply from the agent`;
  }
  return state === 'awaiting' ? `${comments}, awaiting the agent's reply` : comments;
}

/**
 * The name the comment drawer gives `item` of `board`: a node's, a lane's or a
 * group's label, or an edge's ends with its label; `null` when the board does
 * not have it.
 */
export function itemName(board: Board, item: BoardItem): string | null {
  const label = (id: string) => board.nodes.find((node) => node.id === id)?.label ?? id;
  if (item.kind === 'node') {
    return board.nodes.some((node) => node.id === item.id) ? label(item.id) : null;
  }
  if (item.kind === 'lane') {
    return board.lanes.find((lane) => lane.id === item.id)?.label ?? null;
  }
  if (item.kind === 'group') {
    return board.groups.find((group) => group.id === item.id)?.label ?? null;
  }
  const edge = board.edges.find((entry) => entry.id === item.id);
  if (edge === undefined) {
    return null;
  }
  const ends = `${label(edge.from)} → ${label(edge.to)}`;
  return edge.label === null ? ends : `${ends} (${edge.label})`;
}

/**
 * What the drawer says when a comment on `item` was refused with `error`. An
 * item removed while the comment was being written is said to be gone, rather
 * than named by its id as the server's message does.
 */
export function refusalText(error: Error, item: BoardItem): string {
  const gone =
    isDiscussionGone(error) ||
    (error instanceof ApiError &&
      error.code === 'comment_refused' &&
      error.kind?.startsWith('unknown_') === true);
  return gone
    ? `This ${KIND_NAMES[item.kind].toLowerCase()} is no longer on the board, so your comment was not sent.`
    : error.message;
}

/**
 * Whether `error` says the discussion asked for is not on the board: the board
 * does not have it, or what it is about is no longer on the board
 * (`404 discussion_not_found`).
 */
export function isDiscussionGone(error: Error): boolean {
  return error instanceof ApiError && error.code === 'discussion_not_found';
}

/** What the drawer says after a comment was kept, from the answer's notice. */
export function noticeText(notice: AgentNotice): string {
  switch (notice.status) {
    case 'sent':
      return 'The agent was notified.';
    case 'already_waiting':
      return 'The agent was already notified of new comments on this board.';
    case 'not_sent':
      return `The agent was not notified: ${notice.reason}`;
  }
}
