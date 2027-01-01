import type { SessionId } from '@delta/model';
import { Chip } from '@delta/ui-kit';
import { DiscussionIcon } from '../board/BoardIcons';
import { openBoardComments } from '../board/openBoardComments';
import type { BoardCommentMark } from './boardCommentMarks';

/**
 * A comment the agent wrote on a board, in the conversation: the start of it,
 * which opens the board pane on what it is about, with its
 * discussions scrolled to the comment, when clicked.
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
          mark.index === null ? null : { discussionId: mark.discussionId, index: mark.index },
        )
      }
    >
      <DiscussionIcon size={14} />
      <span className="min-w-0 truncate">{mark.excerpt}</span>
    </Chip>
  );
}
