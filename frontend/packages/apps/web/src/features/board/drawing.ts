import type { Point } from './layout';
import type { NodeFont } from './measure';

/** The arrowhead at an edge's target: its length and half its width, px. */
const ARROW_LENGTH = 8;
const ARROW_HALF_WIDTH = 4;

/** The style of one line of text set in `font`, as it was measured. */
export function lineStyle(font: NodeFont) {
  return {
    fontSize: font.size,
    lineHeight: `${font.lineHeight}px`,
    fontWeight: font.weight,
  };
}

/**
 * The route's path, ending where the arrowhead's base starts, and the
 * arrowhead's three corners.
 */
export function routeShape(points: readonly Point[]): { path: string; arrow: string } {
  const tip = points[points.length - 1];
  const before = points[points.length - 2];
  const length = Math.hypot(tip.x - before.x, tip.y - before.y) || 1;
  const [ux, uy] = [(tip.x - before.x) / length, (tip.y - before.y) / length];
  const base = { x: tip.x - ux * ARROW_LENGTH, y: tip.y - uy * ARROW_LENGTH };
  const path = [...points.slice(0, -1), base]
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
    .join(' ');
  const left = { x: base.x - uy * ARROW_HALF_WIDTH, y: base.y + ux * ARROW_HALF_WIDTH };
  const right = { x: base.x + uy * ARROW_HALF_WIDTH, y: base.y - ux * ARROW_HALF_WIDTH };
  return {
    path,
    arrow: `M ${tip.x} ${tip.y} L ${left.x} ${left.y} L ${right.x} ${right.y} Z`,
  };
}

/** The point halfway along a route, by its length. */
export function midpoint(points: readonly Point[]): Point {
  return halfway(points).point;
}

/**
 * The point halfway along a route, by its length, and whether the segment it
 * lies on runs more across than down (`horizontal`).
 */
export function halfway(points: readonly Point[]): { point: Point; horizontal: boolean } {
  const lengths = points
    .slice(1)
    .map((to, index) => Math.hypot(to.x - points[index].x, to.y - points[index].y));
  let left = lengths.reduce((sum, length) => sum + length, 0) / 2;
  for (const [index, length] of lengths.entries()) {
    if (left <= length && length > 0) {
      const [from, to] = [points[index], points[index + 1]];
      const t = left / length;
      return {
        point: { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t },
        horizontal: Math.abs(to.x - from.x) >= Math.abs(to.y - from.y),
      };
    }
    left -= length;
  }
  return { point: points[0], horizontal: true };
}
