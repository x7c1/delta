import type { CSSProperties } from 'react';
import { ThreadIcon } from './BoardIcons';
import { badgeLabel, type CommentBadge } from './comments';

/** The badge's side, px. */
export const BADGE_SIZE = 18;

/**
 * The small thread icon of a node's or edge's comments, drawn on the drawing
 * with no frame around it: the icon's bubble is the badge. Clicking it opens
 * the comment drawer on what it belongs to. Its colours say the strongest
 * state of its threads (see `CommentBadgeState` and board.css); its name and
 * tooltip say how many comments there are, which it does not show.
 *
 * While the comment drawer is open on what it belongs to (`open`), it is drawn
 * in the foreground colour (see board.css). Neither a click nor a double-click
 * on it reaches the node or the drawing.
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
      className={`delta-board-comment-badge nodrag nopan inline-flex items-center justify-center p-0${className === undefined ? '' : ` ${className}`}`}
      style={{ width: BADGE_SIZE, height: BADGE_SIZE, ...style }}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <ThreadIcon
        className={`delta-board-thread-icon h-full w-full${open ? ' delta-board-thread-open' : ''}`}
      />
    </button>
  );
}
