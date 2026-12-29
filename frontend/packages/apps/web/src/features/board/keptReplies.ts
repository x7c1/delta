import type { SessionId } from '@delta/model';
import { itemKey } from './comments';
import type { BoardItem } from './items';

/**
 * The comments typed and not sent, per session, board path and item: a click on
 * the drawing moves the comment drawer to another item or closes it, and what
 * was being written is there again when it comes back. In memory only.
 */
const replies = new Map<string, string>();

function keyOf(sessionId: SessionId, path: string, item: BoardItem): string {
  return [sessionId, path, itemKey(item)].join('\u0000');
}

/** What was typed about `item` and not sent, or the empty string. */
export function keptReply(sessionId: SessionId, path: string, item: BoardItem): string {
  return replies.get(keyOf(sessionId, path, item)) ?? '';
}

/** Keep `text` as what is typed about `item`; empty text keeps nothing. */
export function keepReply(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  text: string,
): void {
  const key = keyOf(sessionId, path, item);
  if (text === '') {
    replies.delete(key);
  } else {
    replies.set(key, text);
  }
}

/** Forget every one. For tests, which share one module. */
export function forgetKeptReplies(): void {
  replies.clear();
}
