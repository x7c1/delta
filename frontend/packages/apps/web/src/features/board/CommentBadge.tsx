import type { CSSProperties } from 'react';
import { ThreadIcon } from './BoardIcons';
import { badgeLabel, type CommentBadge } from './comments';

const LOOK: Record<CommentBadge['state'], string> = {
  unread: 'border-accent bg-accent text-accent-fg',
  awaiting: 'border-accent bg-surface text-accent',
  read: 'border-border-strong bg-surface text-fg-muted',
};

/**
 * The small round thread icon of a node's or edge's comments, drawn on the
 * drawing; clicking it opens the comment drawer on what it belongs to. Its
 * colours say the strongest state of its threads (see `CommentBadgeState`);
 * its name and tooltip say how many comments there are, which it does not
 * show.
 *
 * While the comment drawer is open on what it belongs to (`open`), it is drawn
 * larger, in a ring (see board.css). Neither a click nor a double-click on it
 * reaches the node or the drawing.
 */
export function CommentBadgeButton({
  badge,
  open,
  edge,
  className,
  style,
  onOpen,
}: {
  badge: CommentBadge;
  /** Whether the comment drawer is open on what it belongs to. */
  open: boolean;
  /** The id of the edge it belongs to, when it is an edge's. */
  edge?: string;
  className?: string;
  style?: CSSProperties;
  onOpen: () => void;
}) {
  const label = badgeLabel(badge);
  return (
    <button
      type="button"
      data-testid="board-comment-badge"
      data-state={badge.state}
      data-open={open || undefined}
      data-edge={edge}
      aria-label={label}
      title={label}
      className={`delta-board-comment-badge nodrag nopan inline-flex items-center justify-center rounded-full border shadow-sm ${open ? 'h-5 w-5' : 'h-4 w-4'} ${LOOK[badge.state]}${className === undefined ? '' : ` ${className}`}`}
      style={style}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <ThreadIcon className={open ? 'h-3 w-3' : 'h-2.5 w-2.5'} />
    </button>
  );
}
