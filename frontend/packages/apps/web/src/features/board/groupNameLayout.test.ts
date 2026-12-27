import { afterEach, describe, expect, it } from 'vitest';
import type { Board } from '@delta/wire-gen';
import { crossedNames, groupedBoard, groupFaults, MODULES } from './groupLayout.testkit';
import { CLEARANCE, NAME_INSET } from './groupName';
import { lanedSizes } from './laneLayout.testkit';
import { layout, setLayoutEngineFactory, type BoardLayout, type Rect } from './layout';
import { countRuns } from './layout.testkit';
import { segmentsOf } from './pieces';

/** Where the names of groups stand in a layout, and the edges that come in beside them. */

const LONG = 'the services of the shop';

/** An edge into the first of two lanes in a group. */
const INTO_FIRST_LANE = groupedBoard(
  ['shop'],
  ['shop/clerk', 'shop/till'],
  ['customer', 'clerk/take', 'till/pay'],
  ['customer>take', 'take>pay'],
);
/** The same with one lane. */
const INTO_ONLY_LANE = groupedBoard(
  ['shop'],
  ['shop/clerk'],
  ['customer', 'clerk/take', 'clerk/pack'],
  ['customer>take', 'take>pack'],
);
/** An edge into a small node in a group whose name is longer than the node. */
const LONG_NAME = groupedBoard([LONG], [], ['user', `${LONG}/api`], ['user>api']);
/** An edge through two frames, both with long names. */
const NESTED = groupedBoard(
  [LONG, `${LONG}/the ones that take orders`],
  [],
  ['user', 'the ones that take orders/api'],
  ['user>api'],
);
/** The same as `LONG_NAME`, with nodes and a group in the frame that no edge leaves. */
const WITH_CLOSED = groupedBoard(
  [LONG, `${LONG}/jobs`],
  [],
  [
    'user',
    ...['api', 's3', 'sqs', 'sns', 'kms'].map((id) => `${LONG}/${id}`),
    'jobs/plan',
    'jobs/run',
    'logs',
  ],
  ['user>api', 'plan>run', 'api>logs'],
);

/** How far to the right of the name of `group` each edge passes it. */
function gapsBeside(placed: BoardLayout, group: string): number[] {
  const name = placed.groups.get(group)?.name as Rect;
  return [...placed.edges.values()]
    .flatMap(segmentsOf)
    .filter(
      ({ from, to }) =>
        Math.max(from.y, to.y) > name.y && Math.min(from.y, to.y) < name.y + name.height,
    )
    .map(({ from, to }) => Math.min(from.x, to.x) - (name.x + name.width))
    // Edges that pass outside the frame, at its left, are no concern of the name.
    .filter((gap) => gap > -name.width - NAME_INSET);
}

const laidOut = (board: Board) => layout(board, lanedSizes(board), null);

afterEach(() => {
  setLayoutEngineFactory(null);
});

describe('the names of groups', () => {
  it.each([
    ['an edge into the first lane of a group', INTO_FIRST_LANE],
    ['an edge into the only lane of a group', INTO_ONLY_LANE],
    ['an edge to a small node under a long name', LONG_NAME],
    ['an edge through two frames with long names', NESTED],
    ['a frame that also has parts no edge leaves', WITH_CLOSED],
    ['modules in groups two deep', MODULES],
  ])('stand at the top left, with edges clear of them: %s', async (_, board) => {
    const placed = await laidOut(board);

    for (const [id, { frame, name }] of placed.groups) {
      expect(name.x - frame.x, id).toBeCloseTo(NAME_INSET, 6);
      for (const gap of gapsBeside(placed, id)) {
        expect(gap, id).toBeGreaterThanOrEqual(CLEARANCE - 0.01);
      }
    }
    expect(crossedNames(placed)).toEqual([]);
    expect(groupFaults(board, lanedSizes(board), placed)).toEqual([]);
    expect(await laidOut(board)).toEqual(placed);
  });

  it.each([INTO_FIRST_LANE, INTO_ONLY_LANE])(
    'have an edge into the first lane come in at the right of the lane’s name',
    async (board) => {
      const placed = await laidOut(board);

      const [start, ...rest] = [...(placed.edges.get('e-0') ?? [])].reverse();
      const lane = placed.lanes.get('clerk') as Rect;
      // The last run down from above the lanes, which passes their names.
      const x = rest.find(({ y }) => y < lane.y)?.x ?? start.x;
      const nameWidth = lanedSizes(board).laneNames.get('clerk')?.width ?? 0;
      expect(x).toBeGreaterThan(lane.x + (lane.width + nameWidth) / 2);
      const node = placed.nodes.get('take') as Rect;
      expect(x).toBeGreaterThan(node.x + node.width);
      expect(gapsBeside(placed, 'shop')).toHaveLength(1);
    },
  );

  it('have an edge pass both when it comes in through two frames', async () => {
    const placed = await laidOut(NESTED);

    for (const id of placed.groups.keys()) {
      expect(gapsBeside(placed, id), id).toHaveLength(1);
    }
  });

  it('move what is in a frame no further than an edge needs', async () => {
    const placed = await laidOut(LONG_NAME);

    const [gap] = gapsBeside(placed, LONG);
    expect(gap).toBeLessThan(CLEARANCE + 2);
  });

  it('take no further run of ELK where no edge comes near one', async () => {
    const runs = countRuns();
    const board = groupedBoard(
      ['g', 'g/inner'],
      [],
      ['user', 'inner/api', 'inner/db'],
      ['user>api', 'api>db'],
    );
    const sizes = lanedSizes(board);
    // Names so short that the edge passes well to the right of them.
    const short = new Map(board.groups.map(({ id }) => [id, { width: 8, height: 20 }]));

    const placed = await layout(board, { ...sizes, groupNames: short }, null);

    expect(gapsBeside(placed, 'g')).toHaveLength(1);
    expect(runs()).toBe(1);
    await laidOut(INTO_FIRST_LANE);
    expect(runs()).toBe(2);
    await laidOut(LONG_NAME);
    expect(runs()).toBeGreaterThan(3);
  });
});

describe('lanes in no group', () => {
  it('have an edge into the first of them come in at its left', async () => {
    const board = groupedBoard(
      ['aws'],
      ['clerk', 'till'],
      ['customer', 'clerk/take', 'till/pay', 'aws/web'],
      ['customer>take', 'take>pay', 'pay>web'],
    );
    const placed = await laidOut(board);

    const node = placed.nodes.get('take') as Rect;
    const lane = placed.lanes.get('clerk') as Rect;
    const passing = segmentsOf(placed.edges.get('e-0') ?? []).find(
      ({ from, to }) => from.y <= lane.y && to.y > lane.y,
    );
    expect(passing?.from.x).toBeLessThan(node.x);
  });
});
