import type { Point } from './geometry';

/** The straight pieces of edge routes, and which of them two routes share. */

/** How far apart two parallel segments may lie and still count as one line, px. */
const SHARED_TOLERANCE = 1;

/** A straight run of a route: its two ends. */
export interface Piece {
  from: Point;
  to: Point;
}

/** The non-empty segments of a polyline, in route order. */
export function segmentsOf(points: readonly Point[]): Piece[] {
  return points
    .slice(1)
    .map((to, index) => ({ from: points[index], to }))
    .filter((piece) => pieceLength(piece) > 0);
}

export function pieceLength({ from, to }: Piece): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/**
 * What is left of `segment` once every part that lies on one of `others`
 * (parallel, within {@link SHARED_TOLERANCE}, and overlapping) is taken away.
 * Only horizontal and vertical segments (all an orthogonal route has) can be
 * shared; any other segment is kept whole.
 */
export function unshared(segment: Piece, others: readonly Piece[]): Piece[] {
  const horizontal = segment.from.y === segment.to.y;
  if (!horizontal && segment.from.x !== segment.to.x) {
    return [segment];
  }
  // Positions along the segment's axis, and the fixed coordinate across it.
  const axis = (point: Point) => (horizontal ? point.x : point.y);
  const across = (point: Point) => (horizontal ? point.y : point.x);
  const at = (value: number): Point =>
    horizontal
      ? { x: value, y: segment.from.y }
      : { x: segment.from.x, y: value };
  let free: [number, number][] = [
    [
      Math.min(axis(segment.from), axis(segment.to)),
      Math.max(axis(segment.from), axis(segment.to)),
    ],
  ];
  for (const other of others) {
    const parallel = horizontal
      ? other.from.y === other.to.y
      : other.from.x === other.to.x;
    if (
      !parallel ||
      Math.abs(across(other.from) - across(segment.from)) > SHARED_TOLERANCE
    ) {
      continue;
    }
    const low = Math.min(axis(other.from), axis(other.to));
    const high = Math.max(axis(other.from), axis(other.to));
    free = free.flatMap(([start, end]): [number, number][] =>
      high <= start || low >= end
        ? [[start, end]]
        : [
            ...(low > start ? [[start, low] as [number, number]] : []),
            ...(high < end ? [[high, end] as [number, number]] : []),
          ],
    );
  }
  return free
    .filter(([start, end]) => end - start > SHARED_TOLERANCE)
    .map(([start, end]) => ({ from: at(start), to: at(end) }));
}
