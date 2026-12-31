import type { SessionId } from '@delta/model';
import { itemKey } from './comments';
import type { BoardItem } from './items';

/**
 * The comments typed and not sent, per session, board path, item and thread: a
 * click on the drawing moves the comment drawer to another item or closes it,
 * and the drawer moves between the threads of one item, and what was being
 * written is there again when it comes back. A thread's reply is kept under
 * the thread's id; the first comment of a new thread under `null`, one per
 * item. In memory only.
 */
const replies = new Map<string, string>();

function itemPrefix(sessionId: SessionId, path: string, item: BoardItem): string {
  return [sessionId, path, itemKey(item), ''].join('\u0000');
}

function keyOf(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  threadId: string | null,
): string {
  // A thread id is never empty, so the new thread's key is apart from every thread's.
  return itemPrefix(sessionId, path, item) + (threadId ?? '');
}

/**
 * What was typed in the thread `threadId` on `item`, or, with `null`, as the
 * first comment of a new thread on it, and not sent; or the empty string.
 */
export function keptReply(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  threadId: string | null,
): string {
  return replies.get(keyOf(sessionId, path, item, threadId)) ?? '';
}

/** Keep `text` as what is typed in `threadId` on `item` (see `keptReply`); empty text keeps nothing. */
export function keepReply(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  threadId: string | null,
  text: string,
): void {
  const key = keyOf(sessionId, path, item, threadId);
  if (text === '') {
    replies.delete(key);
  } else {
    replies.set(key, text);
  }
}

/**
 * Where on `item` something other than white space is typed and not sent: the
 * ids of the threads, and `null` for a new thread.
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
      const threadId = key.slice(prefix.length);
      places.push(threadId === '' ? null : threadId);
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
