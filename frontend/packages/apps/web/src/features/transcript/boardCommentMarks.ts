import type { ToolResultBlock, ToolUseBlock } from '@delta/wire-gen';
import type { BoardItem } from '../board/items';

/** A comment the agent wrote on a board, as the conversation links to it. */
export interface BoardCommentMark {
  discussionId: string;
  /** The board's path from the session's working directory. */
  path: string;
  /** What the comment is about. */
  item: BoardItem;
  /**
   * The comment's place in the discussion, from 0; `null` when the output does
   * not say, as before the command printed it.
   */
  index: number | null;
  /** The start of the comment, on one line. */
  excerpt: string;
}

/**
 * What `delta-board reply` and `delta-board comment` print. Mirrors the
 * backend's `replied_text` and `started_text` (`discussion_text.rs`).
 * Older recorded conversations say `thread` for a discussion, so both words
 * are read.
 */
const WRITTEN =
  /^(?:replied in|started) (?:discussion|thread) (\S+) on (node|edge|lane|group) (\S+) .*\nboard: (.+)\ncomment(?: (\d+))?: (.+)$/gm;

/** The text of a tool result, whose content is a string or a list of blocks. */
function resultText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((block: unknown) =>
      typeof block === 'object' &&
      block !== null &&
      'text' in block &&
      typeof block.text === 'string'
        ? block.text
        : '',
    )
    .join('\n');
}

/**
 * The comments the agent wrote on boards with the tool call `use`, in order:
 * read from what the `delta-board` command printed, so a mark does not depend
 * on how the agent words its own reply. Empty for any other call, and while
 * the call has no result.
 */
export function boardCommentMarks(
  use: ToolUseBlock,
  result: ToolResultBlock | undefined,
): BoardCommentMark[] {
  const command =
    typeof use.input === 'object' && use.input !== null && 'command' in use.input
      ? use.input.command
      : undefined;
  if (
    result === undefined ||
    typeof command !== 'string' ||
    !command.includes('delta-board')
  ) {
    return [];
  }
  return [...resultText(result.content).matchAll(WRITTEN)].map(
    ([, discussionId = '', kind, id = '', path = '', place, excerpt = '']) => ({
      discussionId,
      path,
      item: { kind: kind as BoardItem['kind'], id },
      index: place === undefined ? null : Number(place) - 1,
      excerpt,
    }),
  );
}
