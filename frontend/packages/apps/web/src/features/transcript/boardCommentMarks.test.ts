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
  'replied in thread t-1 on node api "API"',
  'board: docs/a.board.json',
  'comment: Then a queue it is.',
].join('\n');
const STARTED = [
  'started thread t-2 on edge e-1 "API" -> "Queue" "enqueues"',
  'board: docs/b.board.json',
  'comment: Sync or async?',
].join('\n');

describe('boardCommentMarks', () => {
  it('reads each comment a call wrote, among its other output', () => {
    const marks = boardCommentMarks(
      use('delta-board reply … && delta-board comment …'),
      result(`before\n${REPLIED}\n${STARTED}\nafter`),
    );
    expect(marks).toEqual([
      {
        threadId: 't-1',
        path: 'docs/a.board.json',
        item: { kind: 'node', id: 'api' },
        excerpt: 'Then a queue it is.',
      },
      {
        threadId: 't-2',
        path: 'docs/b.board.json',
        item: { kind: 'edge', id: 'e-1' },
        excerpt: 'Sync or async?',
      },
    ]);
  });

  it('reads a result given as text blocks', () => {
    expect(
      boardCommentMarks(use('delta-board reply …'), result([{ type: 'text', text: REPLIED }])),
    ).toHaveLength(1);
  });

  it('finds none in another command, or before the result', () => {
    expect(boardCommentMarks(use('cat log.txt'), result(REPLIED))).toEqual([]);
    expect(boardCommentMarks(use('delta-board reply …'), undefined)).toEqual([]);
    expect(
      boardCommentMarks(use('delta-board reply …'), result('replied in thread t-1 on node api "API"')),
    ).toEqual([]);
  });
});
