import { describe, expect, it } from 'vitest';
import type { ToolResultBlock, ToolUseBlock } from '@delta/wire-gen';
import { boardCommentMarks } from './boardCommentMarks';

function use(command: string): ToolUseBlock {
  return { type: 'tool_use', id: 'tu-1', name: 'Bash', input: { command } };
}

function result(content: ToolResultBlock['content']): ToolResultBlock {
  return { type: 'tool_result', tool_use_id: 'tu-1', content, is_error: false };
}

const REPLIED = [
  'replied in discussion t-1 on node api "API"',
  'board: docs/a.board.json',
  'comment 3: Then a queue it is.',
].join('\n');
const STARTED = [
  'started discussion t-2 on edge e-1 "API" -> "Queue" "enqueues"',
  'board: docs/b.board.json',
  'comment 1: Sync or async?',
].join('\n');

describe('boardCommentMarks', () => {
  it('reads each comment a call wrote, among its other output', () => {
    const marks = boardCommentMarks(
      use('delta-board reply … && delta-board comment …'),
      result(`before\n${REPLIED}\n${STARTED}\nafter`),
    );
    expect(marks).toEqual([
      {
        discussionId: 't-1',
        path: 'docs/a.board.json',
        item: { kind: 'node', id: 'api' },
        index: 2,
        excerpt: 'Then a queue it is.',
      },
      {
        discussionId: 't-2',
        path: 'docs/b.board.json',
        item: { kind: 'edge', id: 'e-1' },
        index: 0,
        excerpt: 'Sync or async?',
      },
    ]);
  });

  it('reads what the command printed when it called a discussion a thread', () => {
    const recorded = [
      'replied in thread t-1 on node api "API"',
      'board: docs/a.board.json',
      'comment 3: Then a queue it is.',
      'started thread t-2 on edge e-1 "API" -> "Queue" "enqueues"',
      'board: docs/b.board.json',
      'comment 1: Sync or async?',
    ].join('\n');
    const call = use('delta-board reply … && delta-board comment …');
    const marks = boardCommentMarks(call, result(recorded));
    expect(marks.map((mark) => mark.discussionId)).toEqual(['t-1', 't-2']);
    expect(marks).toEqual(boardCommentMarks(call, result(`${REPLIED}\n${STARTED}`)));
  });

  it.each(['lane', 'group'])('reads a comment about a %s', (kind) => {
    const [mark] = boardCommentMarks(
      use('delta-board comment …'),
      result(STARTED.replace(/edge e-1 .*/, `${kind} backend "Backend"`)),
    );
    expect(mark.item).toEqual({ kind, id: 'backend' });
  });

  it('reads a result given as text blocks', () => {
    expect(
      boardCommentMarks(use('delta-board reply …'), result([{ type: 'text', text: REPLIED }])),
    ).toHaveLength(1);
  });

  it('reads a comment whose place in the discussion the output does not say', () => {
    const [mark] = boardCommentMarks(
      use('delta-board reply …'),
      result(REPLIED.replace('comment 3:', 'comment:')),
    );
    expect(mark).toMatchObject({ index: null, excerpt: 'Then a queue it is.' });
  });

  it('finds none in another command, or before the result', () => {
    expect(boardCommentMarks(use('cat log.txt'), result(REPLIED))).toEqual([]);
    expect(boardCommentMarks(use('delta-board reply …'), undefined)).toEqual([]);
    expect(
      boardCommentMarks(use('delta-board reply …'), result('replied in discussion t-1 on node api "API"')),
    ).toEqual([]);
  });
});
