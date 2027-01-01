import { BADGE_SIZE, COMMENT_BADGE_OVERLAP, COMMENT_BADGE_RISE } from './badgeSize';
import { halfway } from './drawing';
import type { Point, Rect } from './geometry';
import { sideOfLine } from './labelPlaces';

/** Where an edge's comment badge goes on the drawing. */

/**
 * How far an edge's comment badge stands off its line when the edge has no
 * label, in screen px like the badge itself.
 */
const COMMENT_BADGE_STANDOFF = 4;

/**
 * The point of the badge that is placed: the middle of its left side, of its
 * right side, or of its bottom.
 */
export type EdgeBadgeOrigin = 'left' | 'right' | 'bottom';

/**
 * Where an edge's comment badge goes: at its label's top right, as a node's is
 * at the node's top right corner, but mostly beside the label rather than over
 * it, since the label has no margin to spare: its left reaches
 * {@link COMMENT_BADGE_OVERLAP} screen px over the label's box at `zoom`, and
 * its middle is {@link COMMENT_BADGE_RISE} screen px above the box's top. Where
 * the edge's line runs just there, beside the label or above it, the badge goes
 * to the label's top left or bottom right instead, off the line. With no label
 * (`box` undefined), it stands {@link COMMENT_BADGE_STANDOFF} screen px off the
 * line at the middle of the route, where the label would be, rather than over
 * it: to the right of a vertical segment, centred on that point down it, or
 * above a horizontal one, centred on it across. `point` is where on the drawing
 * the badge's `origin` goes.
 */
export function edgeBadgePlace(
  points: readonly Point[],
  box: Rect | undefined,
  zoom: number,
): { point: Point; origin: EdgeBadgeOrigin } {
  if (box === undefined) {
    const { point, horizontal } = halfway(points);
    const off = COMMENT_BADGE_STANDOFF / zoom;
    return horizontal
      ? { point: { x: point.x, y: point.y - off }, origin: 'bottom' }
      : { point: { x: point.x + off, y: point.y }, origin: 'left' };
  }
  const line = sideOfLine(box, points);
  const y =
    line === 'above'
      ? box.y + box.height + COMMENT_BADGE_RISE / zoom
      : box.y - COMMENT_BADGE_RISE / zoom;
  return line === 'right'
    ? { point: { x: box.x + COMMENT_BADGE_OVERLAP / zoom, y }, origin: 'right' }
    : { point: { x: box.x + box.width - COMMENT_BADGE_OVERLAP / zoom, y }, origin: 'left' };
}

/** The box an edge's comment badge covers on the drawing at `zoom` (see {@link edgeBadgePlace}). */
export function edgeBadgeBox(points: readonly Point[], box: Rect | undefined, zoom: number): Rect {
  const { point, origin } = edgeBadgePlace(points, box, zoom);
  const size = BADGE_SIZE / zoom;
  const x = origin === 'left' ? point.x : origin === 'right' ? point.x - size : point.x - size / 2;
  const y = origin === 'bottom' ? point.y - size : point.y - size / 2;
  return { x, y, width: size, height: size };
}
