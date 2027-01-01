import { afterEach, describe, expect, it } from 'vitest';
import type { SessionId } from '@delta/model';
import {
  forgetKeptReplies,
  forgetNotNotified,
  forgetNotNotifiedAnswered,
  keepReply,
  keptReply,
  replyOutcome,
  restoreRefusedReply,
  setReplyOutcome,
} from './keptReplies';
import type { BoardItem } from './items';

const SESSION = 'sess-1' as SessionId;
const PATH = 'flow.board.json';
const END: BoardItem = { kind: 'node', id: 'n2' };
const START: BoardItem = { kind: 'node', id: 'n0' };

afterEach(() => forgetKeptReplies());

describe('restoreRefusedReply', () => {
  it('fills an empty input with the refused text', () => {
    restoreRefusedReply(SESSION, PATH, END, null, 'Is this the end?');
    expect(keptReply(SESSION, PATH, END, null)).toBe('Is this the end?');
  });

  it('replaces an input of white space alone', () => {
    keepReply(SESSION, PATH, END, null, ' \n');
    restoreRefusedReply(SESSION, PATH, END, null, 'Is this the end?');
    expect(keptReply(SESSION, PATH, END, null)).toBe('Is this the end?');
  });

  it('puts the refused text after what the input holds, a blank line between', () => {
    keepReply(SESSION, PATH, END, null, 'A second thought\n');
    restoreRefusedReply(SESSION, PATH, END, null, 'Is this the end?');
    expect(keptReply(SESSION, PATH, END, null)).toBe('A second thought\n\nIs this the end?');
  });

  it('keeps every text refused in a row', () => {
    restoreRefusedReply(SESSION, PATH, END, 't-1', 'First');
    restoreRefusedReply(SESSION, PATH, END, 't-1', 'Second');
    restoreRefusedReply(SESSION, PATH, END, 't-1', 'Third');
    expect(keptReply(SESSION, PATH, END, 't-1')).toBe('First\n\nSecond\n\nThird');
  });
});

describe('the not-notified outcome', () => {
  const notNotified = { kind: 'not-notified', text: 'not notified', comments: 3 } as const;
  const refused = { kind: 'refused', text: 'refused' } as const;

  it('is forgotten on the item the drawer closes on, the refusals kept', () => {
    setReplyOutcome(SESSION, PATH, END, 't-1', notNotified);
    setReplyOutcome(SESSION, PATH, END, 't-2', refused);
    setReplyOutcome(SESSION, PATH, START, 't-3', notNotified);

    forgetNotNotified(SESSION, PATH, END);
    expect(replyOutcome(SESSION, PATH, END, 't-1')).toBeNull();
    expect(replyOutcome(SESSION, PATH, END, 't-2')).toEqual(refused);
    expect(replyOutcome(SESSION, PATH, START, 't-3')).toEqual(notNotified);
  });

  it('is forgotten once the agent has replied after the comment', () => {
    setReplyOutcome(SESSION, PATH, END, 't-1', notNotified);
    setReplyOutcome(SESSION, PATH, END, 't-2', notNotified);
    setReplyOutcome(SESSION, PATH, END, 't-3', refused);

    forgetNotNotifiedAnswered(SESSION, PATH, END, [
      // As it was when the outcome was set.
      { id: 't-1', comments: 3, last_author: 'person' },
      // A comment since, but the person's.
      { id: 't-2', comments: 4, last_author: 'person' },
      { id: 't-3', comments: 9, last_author: 'agent' },
    ]);
    expect(replyOutcome(SESSION, PATH, END, 't-1')).toEqual(notNotified);
    expect(replyOutcome(SESSION, PATH, END, 't-2')).toEqual(notNotified);
    expect(replyOutcome(SESSION, PATH, END, 't-3')).toEqual(refused);

    forgetNotNotifiedAnswered(SESSION, PATH, END, [
      { id: 't-1', comments: 4, last_author: 'agent' },
    ]);
    expect(replyOutcome(SESSION, PATH, END, 't-1')).toBeNull();
    expect(replyOutcome(SESSION, PATH, END, 't-2')).toEqual(notNotified);
  });
});
