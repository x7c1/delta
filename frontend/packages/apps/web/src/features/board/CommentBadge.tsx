import { useEffect, useRef, type CSSProperties } from 'react';
import { useViewportStore } from '@xyflow/react';
import { ThreadIcon } from './BoardIcons';
import { badgeLabel, type CommentBadge } from './comments';

/** Where on the badge each `origin` lies, as a CSS `transform-origin`. */
const ORIGINS = {
  center: 'center',
  left: 'left center',
  bottom: 'center bottom',
  'bottom-right': 'right bottom',
} as const;

/** The badge's side, in screen px: it keeps this size at every zoom. */
export const BADGE_SIZE = 24;

/**
 * The small thread icon of a node's, edge's, lane's or group's comments, drawn on
 * the drawing with no frame around it: the icon's bubble is the badge. Clicking it opens
 * the comment drawer on what it belongs to, or closes it when it is open
 * there. Its colours say the strongest
 * state of its threads (see `CommentBadgeState` and board.css); its name and
 * tooltip say how many comments there are, which it does not show.
 *
 * It is drawn at {@link BADGE_SIZE} screen pixels whatever the zoom, like the
 * selected item's toolbar, so it stays easy to see on a zoomed-out board: it
 * is scaled by the inverse of the zoom about `origin`, the point of it the
 * caller places (by `style`) on the drawing.
 *
 * While the comment drawer is open on what it belongs to (`open`), it is drawn
 * in the foreground colour (see board.css). Neither a click nor a double-click
 * on it reaches the node or the drawing.
 *
 * Pointing at it marks what it belongs to, as pointing at that does: a node holds
 * its badge, and the others are told by `onHover`.
 */
export function CommentBadgeButton({
  badge,
  open,
  edge,
  group,
  className,
  style,
  origin = 'center',
  selected = false,
  onHover,
  onOpen,
  onClose,
}: {
  badge: CommentBadge;
  /** Whether the comment drawer is open on what it belongs to. */
  open: boolean;
  /** The id of the edge it belongs to, when it is an edge's. */
  edge?: string;
  /** The id of the group it belongs to, when it is a group's. */
  group?: string;
  className?: string;
  /** Where it is placed on the drawing; its `transform`, if any, is kept. */
  style?: CSSProperties;
  /** The point of it that `style` places, which stays put as it is scaled. */
  origin?: keyof typeof ORIGINS;
  /** Whether what it belongs to is selected: pointing at it then keeps the toolbar (see `useIdleToolbar`). */
  selected?: boolean;
  /** Told when the pointer comes onto it, and when it leaves or the badge goes from under it. */
  onHover?: (hovered: boolean) => void;
  onOpen: () => void;
  onClose: () => void;
}) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const label = badgeLabel(badge);
  // One with no thread goes when a click on it closes the drawer, and then gets no
  // mouseleave.
  const pointedAt = useRef(false);
  const latestOnHover = useRef(onHover);
  useEffect(() => {
    latestOnHover.current = onHover;
  });
  useEffect(
    () => () => {
      if (pointedAt.current) {
        pointedAt.current = false;
        latestOnHover.current?.(false);
      }
    },
    [],
  );
  const hover = (hovered: boolean) => {
    pointedAt.current = hovered;
    onHover?.(hovered);
  };
  const scale = `scale(${1 / zoom})`;
  return (
    <button
      type="button"
      data-testid="board-comment-badge"
      data-state={badge.state}
      data-open={open || undefined}
      data-selected={selected || undefined}
      data-edge={edge}
      data-group={group}
      aria-label={label}
      title={label}
      className={`delta-board-comment-badge nodrag nopan inline-flex items-center justify-center p-0${className === undefined ? '' : ` ${className}`}`}
      style={{
        width: BADGE_SIZE,
        height: BADGE_SIZE,
        ...style,
        transform: style?.transform === undefined ? scale : `${style.transform} ${scale}`,
        transformOrigin: ORIGINS[origin],
      }}
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
      onClick={(event) => {
        event.stopPropagation();
        if (open) {
          onClose();
        } else {
          onOpen();
        }
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <ThreadIcon
        size={BADGE_SIZE}
        className={`delta-board-thread-icon${open ? ' delta-board-thread-open' : ''}`}
      />
    </button>
  );
}
