import type { SessionId } from '@delta/model';
import { Chip } from '@delta/ui-kit';
import { ThreadIcon } from '../board/BoardIcons';
import { openBoardComments } from '../board/openBoardComments';
import type { BoardCommentMark } from './boardCommentMarks';

/**
 * A comment the agent wrote on a board, in the conversation: the start of it,
 * which opens the board pane on the node or edge it is about, with its
 * threads scrolled to the comment, when clicked.
 */
export function BoardCommentChip({
  sessionId,
  mark,
}: {
  sessionId: SessionId;
  mark: BoardCommentMark;
}) {
  return (
    <Chip
      className="max-w-full"
      ariaLabel={`Show on the board: ${mark.excerpt}`}
      onClick={() =>
        openBoardComments(
          sessionId,
          mark.path,
          mark.item,
          mark.index === null ? null : { threadId: mark.threadId, index: mark.index },
        )
      }
    >
      <ThreadIcon className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 truncate">{mark.excerpt}</span>
    </Chip>
  );
}
