import { useSyncExternalStore } from 'react';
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
 *
 * Kept the same way, below: the sends whose answers have not come, and the
 * outcome of the last send that went wrong, so that they outlast the input,
 * which the drawer unmounts while it shows the list of discussions or a
 * resolved one.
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
  changed();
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

/**
 * What the comment drawer's input says over itself after a send that went
 * wrong: that the agent was not notified, or why the comment was refused.
 */
export interface ReplyOutcome {
  kind: 'not-notified' | 'refused';
  text: string;
}

/**
 * A send whose answer has not come yet: the text sent, and the visit of the
 * input it was sent from (see `enterReplyInput`).
 */
export interface ReplyInFlight {
  text: string;
  visit: object;
}

/** The sends in flight, by the key of the discussion they go to. */
const inFlight = new Map<string, Map<number, ReplyInFlight>>();
let nextSend = 0;
/** The outcome of the last send that went wrong, by the key of its discussion. */
const outcomes = new Map<string, ReplyOutcome>();
/** The visit of each item's input now, by the item's prefix. */
const visits = new Map<string, object>();

/**
 * Note that the input on `item` is now at a place, as the visit `visit` (a new
 * object each time it moves, or is shown afresh), so that the answer to a send
 * can tell whether the input is still where the send was made.
 */
export function enterReplyInput(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  visit: object,
): void {
  visits.set(itemPrefix(sessionId, path, item), visit);
}

/** Note that the visit `visit` of the input on `item` is over, unless another has begun. */
export function leaveReplyInput(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  visit: object,
): void {
  const prefix = itemPrefix(sessionId, path, item);
  if (visits.get(prefix) === visit) {
    visits.delete(prefix);
  }
}

/** Whether the input on `item` is still on the visit `visit`. */
export function staysAtReplyInput(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  visit: object,
): boolean {
  return visits.get(itemPrefix(sessionId, path, item)) === visit;
}

/**
 * Keep a send to `discussionId` on `item` (`null` for a new discussion) as in
 * flight until the function this returns is called.
 */
export function beginReplySend(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  discussionId: string | null,
  send: ReplyInFlight,
): () => void {
  const key = keyOf(sessionId, path, item, discussionId);
  const seq = nextSend++;
  const sends = inFlight.get(key) ?? new Map<number, ReplyInFlight>();
  sends.set(seq, send);
  inFlight.set(key, sends);
  changed();
  return () => {
    sends.delete(seq);
    if (sends.size === 0 && inFlight.get(key) === sends) {
      inFlight.delete(key);
    }
    changed();
  };
}

/**
 * The send the input at `discussionId` on `item`, on the visit `visit`, waits
 * for, if any. A reply waits while any send to its discussion is in flight,
 * however the input moved meanwhile; a new discussion only while the input has
 * not moved since it was sent, since once it moves, "New discussion" is
 * another discussion to start.
 */
export function replyInFlight(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  discussionId: string | null,
  visit: object,
): ReplyInFlight | null {
  const sends = inFlight.get(keyOf(sessionId, path, item, discussionId));
  for (const send of sends?.values() ?? []) {
    if (discussionId !== null || send.visit === visit) {
      return send;
    }
  }
  return null;
}

/** The outcome shown over the input at `discussionId` on `item`, if any. */
export function replyOutcome(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  discussionId: string | null,
): ReplyOutcome | null {
  return outcomes.get(keyOf(sessionId, path, item, discussionId)) ?? null;
}

/** Set, or with `null` clear, the outcome at `discussionId` on `item`. */
export function setReplyOutcome(
  sessionId: SessionId,
  path: string,
  item: BoardItem,
  discussionId: string | null,
  outcome: ReplyOutcome | null,
): void {
  const key = keyOf(sessionId, path, item, discussionId);
  if (outcome === null) {
    outcomes.delete(key);
  } else {
    outcomes.set(key, outcome);
  }
  changed();
}

let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  version += 1;
  for (const listener of [...listeners]) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Renders again whenever something kept here changes: text typed, a send
 * begun or settled, an outcome set.
 */
export function useKeptReplies(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** Forget every one. For tests, which share one module. */
export function forgetKeptReplies(): void {
  replies.clear();
  inFlight.clear();
  outcomes.clear();
  visits.clear();
  changed();
}
