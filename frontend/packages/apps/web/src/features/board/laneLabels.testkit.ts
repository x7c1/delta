import type { Board } from '@delta/wire-gen';
import { boxesOverlap, lanedBoard } from './laneLayout.testkit';
import type { Point, Rect } from './layout';
import { segmentsOf, type Piece } from './pieces';

/** Boards crowded with labels, and what the labels of one laid out hide. */

/** Whether `box` hides some of the segment. */
export function hides(box: Rect, { from, to }: Piece): boolean {
  return (
    Math.max(from.x, to.x) > box.x &&
    Math.min(from.x, to.x) < box.x + box.width &&
    Math.max(from.y, to.y) > box.y &&
    Math.min(from.y, to.y) < box.y + box.height
  );
}

/** Each other edge and other label that a label lies over, in words. */
export function coveredByLabels(
  edges: ReadonlyMap<string, readonly Point[]>,
  labels: ReadonlyMap<string, Rect>,
): string[] {
  return [...labels].flatMap(([id, box]) => [
    ...[...edges].flatMap(([other, points]) =>
      other !== id && segmentsOf(points).some((piece) => hides(box, piece))
        ? [`the label of ${id} covers ${other}`]
        : [],
    ),
    ...[...labels].flatMap(([other, theirs]) =>
      other > id && boxesOverlap(box, theirs) ? [`the labels of ${id} and ${other} overlap`] : [],
    ),
  ]);
}

const LABELS = ['ok', 'retry', 'approved', 'sold out', 'in stock', 'asks again', 'hand it over', 'when it is late'];

/**
 * A process through 3 to 5 lanes, the same for the same `seed`: 10 to 16 nodes,
 * each reached from one a little before it, with some more edges on, a few of
 * them back, and a label on three in four.
 */
export function generatedFlow(seed: number): Board {
  let state = seed;
  const next = (below: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
  // The first numbers of seeds side by side are alike.
  for (let skipped = 0; skipped < 5; skipped += 1) {
    next(1);
  }
  const lanes = Array.from({ length: 3 + next(3) }, (_, index) => `l${index}`);
  const count = 10 + next(7);
  const nodes = Array.from({ length: count }, (_, index) => `${lanes[next(lanes.length)]}/n${index}`);
  const pairs = new Set<string>();
  for (let to = 1; to < count; to += 1) {
    pairs.add(`n${Math.max(0, to - 1 - next(3))}>n${to}`);
  }
  for (let more = 0; more < count / 3; more += 1) {
    const from = next(count - 1);
    const to = Math.min(count - 1, from + 1 + next(4));
    pairs.add(next(5) === 0 ? `n${to}>n${from}` : `n${from}>n${to}`);
  }
  return lanedBoard(
    lanes,
    nodes,
    [...pairs].map((pair) => (next(4) === 0 ? pair : `${pair}:${LABELS[next(LABELS.length)]}`)),
  );
}
