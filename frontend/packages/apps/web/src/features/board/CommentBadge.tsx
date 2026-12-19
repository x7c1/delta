import type { CSSProperties } from 'react';
import { badgeLabel, type CommentBadge } from './comments';

const LOOK: Record<CommentBadge['state'], string> = {
  unread: 'border-accent bg-accent text-accent-fg',
  awaiting: 'border-accent bg-surface text-accent',
  read: 'border-border-strong bg-surface text-fg-muted',
};

/**
 * The small round count of a node's or edge's comments, drawn on the
 * drawing; clicking it opens the comment drawer on what it belongs to. Its
 * look says the strongest state of its threads (see `CommentBadgeState`).
 * Neither a click nor a double-click on it reaches the node or the drawing.
 */
export function CommentBadgeButton({
  badge,
  edge,
  className,
  style,
  onOpen,
}: {
  badge: CommentBadge;
  /** The id of the edge it belongs to, when it is an edge's. */
  edge?: string;
  className?: string;
  style?: CSSProperties;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="board-comment-badge"
      data-state={badge.state}
      data-edge={edge}
      aria-label={badgeLabel(badge)}
      title={badgeLabel(badge)}
      className={`delta-board-comment-badge nodrag nopan inline-flex h-4 min-w-4 items-center justify-center rounded-full border px-1 text-[10px] font-semibold leading-none shadow-sm ${LOOK[badge.state]}${className === undefined ? '' : ` ${className}`}`}
      style={style}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {badge.count}
    </button>
  );
}
