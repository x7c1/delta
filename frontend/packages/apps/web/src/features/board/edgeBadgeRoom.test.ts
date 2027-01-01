import { afterEach, describe, expect, it } from 'vitest';
import Elk, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { Board } from '@delta/wire-gen';
import { COMMENT_BADGE_REACH } from './badgeSize';
import { edgeBadgeBox } from './edgeBadge';
import { LABEL_BADGE_ROOM, placeLabels } from './edgeLabels';
import { groupedBoard } from './groupLayout.testkit';
import { LABEL_APART, LABEL_CLEARANCE, LABEL_SIDE_BY_SIDE } from './labelPlaces';
import { boxesOverlap, lanedBoard, lanedSizes } from './laneLayout.testkit';
import { layout, setLayoutEngineFactory, type BoardSizes, type Point, type Rect } from './layout';
import { segmentsOf } from './pieces';

/**
 * The room the layout keeps beside each edge label for its comment badge, which
 * reaches out past the label's side: labels side by side stand far enough
 * apart that the badge of one never covers the other at 100 % zoom.
 */

/** Lay `board` out and place its labels, with the routes and the labels by the ids of their edges. */
async function labelled(board: Board, sizes: BoardSizes = lanedSizes(board)) {
  const placed = await layout(board, sizes, null);
  const labels = placeLabels(placed.edges, sizes.edgeLabels, placed);
  return { routes: placed.edges, labels };
}

/** The labels that the comment badge of another edge's label covers at 100 % zoom, in words. */
function coveredByBadges(
  routes: ReadonlyMap<string, readonly Point[]>,
  labels: ReadonlyMap<string, Rect>,
): string[] {
  return [...labels].flatMap(([id, box]) => {
    const badge = edgeBadgeBox(routes.get(id) ?? [], box, 1);
    return [...labels]
      .filter(([other, otherBox]) => other !== id && boxesOverlap(badge, otherBox))
      .map(([other]) => `the badge of ${id} covers ${other}`);
  });
}

/** The space across between the two labels, which have some height in common: side by side. */
function spaceBetween(a: Rect, b: Rect): number {
  expect(a.y < b.y + b.height && b.y < a.y + a.height).toBe(true);
  return Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
}

/** Whether the label `box` lies on its route, rather than beside it. */
function isOnLine(box: Rect, route: readonly Point[]): boolean {
  return segmentsOf(route).some(
    ({ from, to }) =>
      Math.min(from.x, to.x) <= box.x + box.width &&
      Math.max(from.x, to.x) >= box.x &&
      Math.min(from.y, to.y) <= box.y + box.height &&
      Math.max(from.y, to.y) >= box.y,
  );
}

/** Two labelled edges from one node to two nodes side by side, on a board with no lanes and no groups. */
const FORK = lanedBoard([], ['a', 'b', 'c'], ['a>b:send order', 'a>c:reply now']);

describe('the room kept for the comment badges of edge labels', () => {
  it('keeps the badge of a label off the label beside it at 100 % zoom', async () => {
    const { routes, labels } = await labelled(FORK);

    const [first, second] = [labels.get('e-0'), labels.get('e-1')] as Rect[];
    expect(spaceBetween(first, second)).toBeGreaterThanOrEqual(COMMENT_BADGE_REACH);
    expect(coveredByBadges(routes, labels)).toEqual([]);
  });

  it('keeps a label beside its line as far from other edges as ever', () => {
    const down = (x: number) => [{ x, y: 0 }, { x, y: 48 }];
    const size = { width: 40, height: 16 };
    // The label goes beside its line, as `left` leaves no place on it; `right` is `gap` from where it would end.
    const at = (gap: number) =>
      placeLabels(
        new Map([['e', down(50)], ['left', down(36)], ['right', down(94 + gap)]]),
        new Map([['e', size]]),
      ).get('e') as Rect;

    expect(at(LABEL_APART).x).toBe(54);
    expect(at(LABEL_APART - 1).x).not.toBe(54);
  });

  describe('reserves the room for the badge', () => {
    afterEach(() => {
      setLayoutEngineFactory(null);
    });

    /** The widths of the edge labels handed to ELK, by the ids of their edges, as `board` is laid out. */
    async function widthsGivenToElk(board: Board): Promise<Map<string, number>> {
      const elk = new Elk();
      const widths = new Map<string, number>();
      const collect = ({ children = [], edges = [] }: ElkNode) => {
        for (const { id, labels = [] } of edges) {
          labels.forEach(({ width = 0 }) => widths.set(id, width));
        }
        children.forEach(collect);
      };
      setLayoutEngineFactory(() => ({
        layout: (graph) => {
          collect(graph);
          return elk.layout(graph);
        },
        terminate: () => {},
      }));
      await layout(board, lanedSizes(board), null);
      return widths;
    }

    /** Each label's width with {@link LABEL_CLEARANCE} on either side and the badge's room. */
    const withRoom = (board: Board) =>
      new Map(
        [...lanedSizes(board).edgeLabels].map(([id, { width }]) => [
          id,
          width + 2 * LABEL_CLEARANCE + LABEL_BADGE_ROOM,
        ]),
      );

    it('on a board with no lanes and no groups', async () => {
      expect(await widthsGivenToElk(FORK)).toEqual(withRoom(FORK));

      const { routes, labels } = await labelled(FORK);
      expectApartOnTheirLines(routes, labels);
    });

    it('in a group', async () => {
      const board = groupedBoard(['g'], [], ['g/a', 'g/b', 'g/c'], ['a>b:send order', 'a>c:reply now']);

      expect(await widthsGivenToElk(board)).toEqual(withRoom(board));

      const { routes, labels } = await labelled(board);
      expectApartOnTheirLines(routes, labels);
    });

    it('in a lane', async () => {
      // Two labelled edges straight down one lane, each between two nodes narrower than its
      // label: the lines run as far apart as the room the lane keeps for a label.
      const board = lanedBoard(
        ['one'],
        ['one/a', 'one/b', 'one/c', 'one/d'],
        ['a>c:first one', 'b>d:second on'],
      );
      const narrow = { width: 45, height: 40 };
      const nodes = new Map(board.nodes.map((node) => [node.id, narrow]));

      const { routes, labels } = await labelled(board, { ...lanedSizes(board), nodes });

      expectApartOnTheirLines(routes, labels);
    });
  });
});

/**
 * Expect the labels of `e-0` and `e-1` on their own lines, side by side,
 * {@link LABEL_SIDE_BY_SIDE} or more apart, and neither badge over the other label.
 */
function expectApartOnTheirLines(
  routes: ReadonlyMap<string, readonly Point[]>,
  labels: ReadonlyMap<string, Rect>,
): void {
  const [first, second] = [labels.get('e-0'), labels.get('e-1')] as Rect[];
  expect(isOnLine(first, routes.get('e-0') ?? [])).toBe(true);
  expect(isOnLine(second, routes.get('e-1') ?? [])).toBe(true);
  expect(spaceBetween(first, second)).toBeGreaterThanOrEqual(LABEL_SIDE_BY_SIDE);
  expect(coveredByBadges(routes, labels)).toEqual([]);
}
