import { describe, expect, it } from 'vitest';
import type { Board } from '@delta/wire-gen';
import { goodLabelPlaces, placeLabels } from './edgeLabels';
import { layoutGrid } from './laneGrid';
import { coveredByLabels, generatedFlow, hides } from './laneLabels.testkit';
import { faults, lanedBoard, lanedSizes } from './laneLayout.testkit';
import { layoutUncrossedGrid } from './laneOrder';
import { withLabelRoom } from './laneRoom';
import { layout, type Point, type Rect } from './layout';
import { segmentsOf } from './pieces';

/** Where the labels of a board with lanes go, and the room its grid makes for them. */

async function labelled(board: Board, sizes = lanedSizes(board)) {
  const placed = await layout(board, sizes, null);
  expect(faults(board, sizes, placed)).toEqual([]);
  const labels = placeLabels(placed.edges, sizes.edgeLabels, placed);
  const covered = coveredByLabels(placed.edges, labels);
  /** The label and route of the edge `from>to`. */
  const of = (from: string, to: string) => {
    const id = board.edges.find((edge) => edge.from === from && edge.to === to)?.id ?? '';
    return { label: labels.get(id) as Rect, route: placed.edges.get(id) as readonly Point[] };
  };
  return { placed, covered, of };
}

/** The generated boards: 100 of them, always the same (see `generatedFlow`). */
const SEEDS = Array.from({ length: 100 }, (_, index) => index + 1);

/** One edge straight down, one turning off to another lane, 14 px from it. */
const BRANCH = lanedBoard(
  ['one', 'two'],
  ['one/a', 'one/b', 'two/c'],
  ['a>b:goes straight on', 'a>c:turns off'],
);

/**
 * The outer two of three edges turn off to either side of the middle one. `a` is
 * last, as the fourth node is the tall one (see `lanedSizes`): the gap is no
 * higher than it must be.
 */
const FORK = lanedBoard(
  ['left', 'middle', 'right'],
  ['left/b', 'middle/c', 'right/d', 'middle/a'],
  ['a>b:to the left', 'a>c:straight on', 'a>d:to the right'],
);

describe('the labels of a board with lanes', () => {
  it('cover neither of two edges that part below one node', async () => {
    const { covered } = await labelled(BRANCH);

    expect(covered).toEqual([]);
  });

  it('stand apart on two edges straight down to two nodes side by side', async () => {
    const board = lanedBoard(
      ['one'],
      ['one/a', 'one/b', 'one/c'],
      ['a>b:the first of these', 'a>c:the second of these'],
    );
    const sizes = lanedSizes(board);
    // Wide enough for both lines to run straight down from it, 104 px apart: less than either label.
    const nodes = new Map([...sizes.nodes, ['a', { width: 400, height: 40 }] as const]);
    const { covered, of } = await labelled(board, { ...sizes, nodes });

    expect(covered).toEqual([]);
    const lines = [of('a', 'b').route, of('a', 'c').route];
    expect(lines.map((route) => route.length)).toEqual([2, 2]);
    expect(lines[1][0].x - lines[0][0].x).toBeLessThan(120);
    const [first, second] = [of('a', 'b').label, of('a', 'c').label];
    expect(second.x - (first.x + first.width)).toBeGreaterThanOrEqual(12);
  });

  it('go on the middle of three edges below the turns of the outer two', async () => {
    const { covered, of } = await labelled(FORK);

    expect(covered).toEqual([]);
    const { label, route } = of('a', 'c');
    const [line] = segmentsOf(route).filter((piece) => hides(label, piece));
    expect(line.from.x).toBe(line.to.x);
    expect(label.x + label.width / 2).toBeCloseTo(line.from.x);
    expect(label.y - line.from.y).toBeGreaterThanOrEqual(12);
    expect(line.to.y - (label.y + label.height)).toBeGreaterThanOrEqual(12);
    for (const side of ['b', 'd']) {
      expect(of('a', side).route[1].y).toBeLessThan(label.y);
    }
  });

  it('get that room on a grid within a group, and on one that edges cross the border of', async () => {
    const inGroup = {
      ...FORK,
      groups: [{ id: 'shop', label: 'shop', group: null }],
      lanes: FORK.lanes.map((lane) => ({ ...lane, group: 'shop' })),
    };
    // A node above the lanes that leads in, and one below them that `c` leads out to.
    const crossed = lanedBoard(
      ['left', 'middle', 'right'],
      ['left/b', 'middle/c', 'right/d', 'middle/a', 'start', 'end'],
      ['a>b:to the left', 'a>c:straight on', 'a>d:to the right', 'start>a:comes in', 'c>end:goes out'],
    );
    for (const board of [inGroup, crossed]) {
      const { covered, of } = await labelled(board);

      expect(covered).toEqual([]);
      const { label, route } = of('a', 'c');
      expect(route).toHaveLength(2);
      expect(label.x + label.width / 2).toBeCloseTo(route[0].x);
      for (const side of ['b', 'd']) {
        const turn = segmentsOf(of('a', side).route).find(({ from, to }) => from.y === to.y);
        expect(turn?.from.y).toBeLessThan(label.y);
      }
    }
  });

  it('move nothing across the board for the room they are given, and only what is below it down', () => {
    const sizes = lanedSizes(FORK);

    const before = layoutGrid(FORK, sizes);
    const after = layoutUncrossedGrid(FORK, sizes);

    expect(after.width).toBe(before.width);
    expect(after.height).toBeGreaterThan(before.height);
    expect(after.nodes.get('a')).toEqual(before.nodes.get('a'));
    for (const [id, rect] of before.nodes) {
      expect(after.nodes.get(id)).toMatchObject({ x: rect.x, width: rect.width });
    }
  });

  it('change no box and no route where each has a place on or beside its line', async () => {
    // A label of `BRANCH` goes beside its line, so no gap is made higher for it.
    const { placed } = await labelled(BRANCH);
    expect(Object.fromEntries(placed.nodes)).toEqual({
      a: { x: 87, y: 48, width: 70, height: 40 },
      b: { x: 72, y: 136, width: 100, height: 40 },
      c: { x: 244, y: 136, width: 130, height: 40 },
    });
    expect([...placed.edges.values()]).toEqual([
      [{ x: 115, y: 88 }, { x: 115, y: 136 }],
      [{ x: 129, y: 88 }, { x: 129, y: 112 }, { x: 309, y: 112 }, { x: 309, y: 136 }],
    ]);

    const grids = SEEDS.map((seed) => {
      const board = generatedFlow(seed);
      const sizes = lanedSizes(board);
      const grid = layoutGrid(board, sizes);
      const { crowded } = goodLabelPlaces(grid.edges, sizes.edgeLabels, { ...grid, groups: new Map() });
      return { sizes, grid, crowded };
    });
    const roomy = grids.filter(({ crowded }) => crowded.size === 0);
    expect(roomy.length).toBeGreaterThan(SEEDS.length / 2);
    for (const { grid, sizes } of roomy) {
      expect(withLabelRoom(grid, sizes)).toBe(grid);
    }
  });

  it('cover another edge or label on no more than one of 100 generated boards', async () => {
    const covering: number[] = [];
    for (const seed of SEEDS) {
      const board = generatedFlow(seed);
      const sizes = lanedSizes(board);
      const placed = await layout(board, sizes, null);
      const labels = placeLabels(placed.edges, sizes.edgeLabels, placed);
      if (coveredByLabels(placed.edges, labels).length > 0) {
        covering.push(seed);
      }
    }

    // With every label centred on its line, 68 of them would. On the one allowed, a label has
    // lines too near on both sides at every height, which only a wider board would clear.
    expect(covering.length).toBeLessThanOrEqual(1);
  });
});
