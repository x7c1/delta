import type { SessionId } from '@delta/model';
import { itemKey } from './comments';
import type { BoardItem } from './items';

/**
 * The comments typed and not sent, per session, board path, item and
 * discussion: a click on the drawing moves the comment drawer to another item
 * or closes it, and the drawer moves between the discussions of one item, and
 * what was being written is there again when it comes back. A discussion's
 * reply is kept under the discussion's id; the first comment of a new
 * discussion under `null`, one per item. In memory only.
 */
const replies = new Map<string, string>();

function itemPrefix(sessionId: SessionId, path: string, item: BoardItem): string {
  return [sessionId, path, itemKey(item), ''].join('\u0000');
}

function keyOf(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  discussionId: string | null,
): string {
  // A discussion id is never empty, so the new discussion's key is apart from
  // every discussion's.
  return itemPrefix(sessionId, path, item) + (discussionId ?? '');
}

/**
 * What was typed in the discussion `discussionId` on `item`, or, with `null`,
 * as the first comment of a new discussion on it, and not sent; or the empty
 * string.
 */
export function keptReply(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  discussionId: string | null,
): string {
  return replies.get(keyOf(sessionId, path, item, discussionId)) ?? '';
}

/** Keep `text` as what is typed in `discussionId` on `item` (see `keptReply`); empty text keeps nothing. */
export function keepReply(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  discussionId: string | null,
  text: string,
): void {
  const key = keyOf(sessionId, path, item, discussionId);
  if (text === '') {
    replies.delete(key);
  } else {
    replies.set(key, text);
  }
}

/**
 * Where on `item` something other than white space is typed and not sent: the
 * ids of the discussions, and `null` for a new discussion.
 */
export function keptReplyPlaces(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
): (string | null)[] {
  const prefix = itemPrefix(sessionId, path, item);
  const places: (string | null)[] = [];
  for (const [key, text] of replies) {
    if (key.startsWith(prefix) && text.trim() !== '') {
      const discussionId = key.slice(prefix.length);
      places.push(discussionId === '' ? null : discussionId);
    }
  }
  return places;
}

/** Whether something other than white space is typed and not sent anywhere on `item`. */
export function keepsReplyAbout(sessionId: SessionId, path: string, item: BoardItem): boolean {
  return keptReplyPlaces(sessionId, path, item).length > 0;
}

/** Forget every one. For tests, which share one module. */
export function forgetKeptReplies(): void {
  replies.clear();
}
