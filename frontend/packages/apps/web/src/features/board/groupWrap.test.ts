import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Board } from '@delta/wire-gen';
import { crossedNames, groupedBoard, groupFaults, INFRASTRUCTURE } from './groupLayout.testkit';
import { boxesOverlap, lanedSizes } from './laneLayout.testkit';
import { crossingsOf } from './laneOrder';
import {
  drawingBounds,
  layout,
  LAYOUT_TIMEOUT_MS,
  LayoutTimeoutError,
  setLayoutEngineFactory,
  type BoardLayout,
  type BoardSizes,
  type Rect,
} from './layout';
import { countRuns, countWork } from './layout.testkit';

/** Six services, each a group of nodes that edges join: by its name, its nodes and edges. */
const SERVICES: Record<string, [nodes: string[], edges: string[]]> = {
  order: [
    ['order-api', 'order-worker', 'order-db', 'order-cache'],
    ['order-api>order-worker', 'order-api>order-cache', 'order-worker>order-db'],
  ],
  stock: [['stock-api', 'stock-db'], ['stock-api>stock-db']],
  pay: [
    ['pay-api', 'pay-gateway', 'pay-worker', 'ledger'],
    ['pay-api>pay-gateway', 'pay-api>pay-worker', 'pay-worker>ledger'],
  ],
  ship: [['ship-api', 'planner', 'ship-db'], ['ship-api>planner', 'planner>ship-db']],
  notify: [
    ['notify-api', 'mail', 'sms', 'push'],
    ['notify-api>mail', 'notify-api>sms', 'notify-api>push'],
  ],
  report: [['collector', 'warehouse', 'chart'], ['collector>warehouse', 'warehouse>chart']],
};
const NAMES = Object.keys(SERVICES);
const INNER = NAMES.flatMap((name) => SERVICES[name][1]);
const SERVICE_NODES = NAMES.flatMap((name) => SERVICES[name][0].map((node) => `${name}/${node}`));
const IN_SYSTEM = ['system', ...NAMES.map((name) => `system/${name}`)];
const ENTRIES = NAMES.map((name) => `gateway>${SERVICES[name][0][0]}`);
const SINGLES = ['s3', 'sqs', 'sns', 'kms', 'ecr'];

const SIX_IN_ONE = groupedBoard(IN_SYSTEM, [], SERVICE_NODES, INNER);
const SIX_IN_NONE = groupedBoard(NAMES, [], SERVICE_NODES, INNER);
const TWELVE_NODES = groupedBoard(
  ['managed'],
  [],
  Array.from({ length: 12 }, (_, index) => `managed/n${index}`),
  [],
);
/** The six groups with a node outside that leads to each. */
const ENTRY = groupedBoard(IN_SYSTEM, [], ['gateway', ...SERVICE_NODES], [...ENTRIES, ...INNER]);
/** The same, with single nodes beside the groups. */
const ENTRY_AND_SINGLES = groupedBoard(
  IN_SYSTEM,
  [],
  ['gateway', ...SERVICE_NODES, ...SINGLES.map((id) => `system/${id}`)],
  [...ENTRIES, ...INNER],
);
/** `ENTRY`, with each group leading on to a node below them all. */
const THROUGH = groupedBoard(
  IN_SYSTEM,
  [],
  ['gateway', ...SERVICE_NODES, 'logs'],
  [
    ...ENTRIES,
    ...['order-worker', 'stock-api', 'pay-worker', 'planner', 'push', 'chart'].map(
      (node) => `${node}>logs`,
    ),
    ...INNER,
  ],
);
/** A joined part that is tall and narrow, with groups and single nodes that nothing joins. */
const TALL_NODES = [
  'user',
  'public/alb',
  'private/web',
  'private/api',
  'private/rds',
  ...SERVICE_NODES.filter((node) => /^(stock|pay|ship|notify)\//.test(node)),
  ...SINGLES.map((id) => `vpc/${id}`),
];
const TALL_EDGES = [
  'user>alb:HTTPS',
  'alb>web',
  'web>api',
  'api>rds:SQL',
  ...INNER.filter((edge) => /^(stock|pay|ship|planner|notify)/.test(edge)),
];
const TALL_GROUPS = [
  'vpc',
  ...['public', 'private', 'stock', 'pay', 'ship', 'notify'].map((id) => `vpc/${id}`),
];
const TALL = groupedBoard(TALL_GROUPS, [], TALL_NODES, TALL_EDGES);
const TALL_AND_ON = groupedBoard(
  TALL_GROUPS,
  [],
  [...TALL_NODES, 'stripe', 'metrics'],
  [...TALL_EDGES, 'api>stripe:pays', 'web>metrics'],
);
/** A joined part that is wide and low. */
const LOW_NODES = [
  'user',
  'vpc/alb',
  ...['top', 'search', 'cart', 'mypage', 'admin'].map((id) => `web/${id}`),
  ...SINGLES.map((id) => `vpc/${id}`),
];
const LOW_EDGES = ['user>alb', 'alb>top', 'alb>search', 'alb>cart', 'alb>mypage', 'alb>admin'];
const LOW = groupedBoard(['vpc', 'vpc/web'], [], LOW_NODES, LOW_EDGES);
const LOW_AND_ON = groupedBoard(
  ['vpc', 'vpc/web'],
  [],
  [...LOW_NODES, 'stripe'],
  [...LOW_EDGES, 'cart>stripe:pays'],
);
const WITH_LANES = groupedBoard(
  ['trade', 'trade/flow', 'trade/pay', 'trade/ship', 'trade/notify'],
  ['flow/web', 'flow/depot', 'flow/office'],
  [
    'web/cart',
    'web/checkout',
    'depot/reserve',
    'office/charge',
    'depot/dispatch',
    ...SERVICE_NODES.filter((node) => /^(pay|ship|notify)\//.test(node)),
    'trade/s3',
    'trade/sqs',
  ],
  [
    'cart>checkout',
    'checkout>reserve',
    'reserve>charge',
    'charge>dispatch',
    ...INNER.filter((edge) => /^(pay|ship|planner|notify)/.test(edge)),
  ],
);

/** Eight nodes one below the other, `step0` to `step7`: a part taller than it is wide. */
const CHAIN = Array.from({ length: 8 }, (_, index) => `step${index}`);
const CHAIN_EDGES = CHAIN.slice(1).map((id, index) => `${CHAIN[index]}>${id}`);
const LANED = ['one', 'two', 'three'];
/** Three groups with lanes in one group, below the chain, whose last node leads to each. */
const LANED_BELOW_TALL = groupedBoard(
  ['system', ...LANED.map((id) => `system/${id}`)],
  LANED.flatMap((id) => [`${id}/${id}-left`, `${id}/${id}-right`]),
  [...CHAIN, ...LANED.flatMap((id) => [`${id}-left/${id}-a`, `${id}-right/${id}-b`])],
  [...CHAIN_EDGES, ...LANED.flatMap((id) => [`step7>${id}-a`, `${id}-a>${id}-b`])],
);
/** Single nodes in one group, below the chain. */
const SINGLES_BELOW_TALL = groupedBoard(
  ['system'],
  [],
  [...CHAIN, ...SINGLES.map((id) => `system/${id}`)],
  [...CHAIN_EDGES, ...SINGLES.map((id) => `step7>${id}`)],
);
/** `inner` groups in a group that stands beside `beside` groups in `outer`, all below the chain. */
function nestedBelowTall(inner: string[], beside: string[]): Board {
  const groups = [...inner, ...beside];
  return groupedBoard(
    [
      'outer',
      'outer/inner',
      ...inner.map((id) => `inner/${id}`),
      ...beside.map((id) => `outer/${id}`),
    ],
    [],
    [...CHAIN, ...groups.map((id) => `${id}/${id}1`)],
    [...CHAIN_EDGES, ...groups.map((id) => `step7>${id}1`)],
  );
}
const MANY_IN_INNER = nestedBelowTall(['a', 'b', 'c', 'd', 'e'], ['p']);
const MANY_IN_OUTER = nestedBelowTall(['a', 'b'], ['p', 'q', 'r', 's', 't']);
/**
 * Two groups of groups side by side, `top` leading to each of the groups in
 * them. Rows in `left` do not give a better drawing here; rows in `right` do.
 */
const IN_LEFT = ['a', 'b', 'c'];
const IN_RIGHT = ['p', 'q', 'r', 's'];
const ONE_OF_TWO = groupedBoard(
  ['left', 'right', ...IN_LEFT.map((id) => `left/${id}`), ...IN_RIGHT.map((id) => `right/${id}`)],
  [],
  ['top', 'end', ...[...IN_LEFT, ...IN_RIGHT].map((id) => `${id}/${id}1`)],
  [...[...IN_LEFT, ...IN_RIGHT].map((id) => `top>${id}1`), 's1>end', 'p1>a1'],
);

function frame(placed: BoardLayout, id: string): Rect {
  const group = placed.groups.get(id);
  if (group === undefined) {
    throw new Error(`no frame for ${id}`);
  }
  return group.frame;
}

function node(placed: BoardLayout, id: string): Rect {
  const rect = placed.nodes.get(id);
  if (rect === undefined) {
    throw new Error(`no place for ${id}`);
  }
  return rect;
}

/** `rects`, in the order given, by the rows they stand on: a new one where the next is not to the right. */
function rowsOf(rects: Rect[]): Rect[][] {
  const rows: Rect[][] = [];
  for (const rect of rects) {
    const row = rows.at(-1);
    const before = row?.at(-1);
    if (row !== undefined && before !== undefined && rect.x >= before.x + before.width) {
      row.push(rect);
    } else {
      rows.push([rect]);
    }
  }
  return rows;
}

/** Expect `rects` on several rows, in order, each level at its top and under the one before. */
function expectRows(rects: Rect[]): void {
  const rows = rowsOf(rects);
  expect(rows.length).toBeGreaterThan(1);
  for (const [index, row] of rows.entries()) {
    expect(new Set(row.map(({ y }) => y)).size).toBe(1);
    if (index > 0) {
      const above = Math.max(...rows[index - 1].map(({ y, height }) => y + height));
      expect(row[0].y).toBeGreaterThan(above);
    }
  }
}

/** Whether one of `rects` is wholly under another. */
function isOnRows(rects: Rect[]): boolean {
  const highest = Math.min(...rects.map(({ y, height }) => y + height));
  return rects.some(({ y }) => y > highest);
}

/** How far `rect` is from three wide and two high. */
function off({ width, height }: Rect): number {
  return Math.abs(Math.log(width / height / 1.5));
}

/** About what a frame would be around `rects` in one row. */
function oneRow(rects: Rect[]): Rect {
  return {
    x: 0,
    y: 0,
    width: rects.reduce((sum, { width }) => sum + width + 32, 0),
    height: Math.max(...rects.map(({ height }) => height)) + 52,
  };
}

const bounds = (placed: BoardLayout) => drawingBounds(placed, new Map()) as Rect;

/** 60 nodes in 12 groups, six in each of two outer groups. A node outside leads to each of the first six. */
function sixty(): Board {
  const groups = Array.from({ length: 12 }, (_, index) => `g${index}`);
  const nodes = (group: string) => [0, 1, 2, 3, 4].map((index) => `${group}n${index}`);
  return groupedBoard(
    ['left', 'right', ...groups.map((group, index) => `${index < 6 ? 'left' : 'right'}/${group}`)],
    [],
    ['entry', ...groups.flatMap((group) => nodes(group).map((node) => `${group}/${node}`))],
    groups.flatMap((group, index) => {
      const [a, b, c, d] = nodes(group);
      return [`${a}>${b}`, `${a}>${c}`, `${b}>${d}`, ...(index < 6 ? [`entry>${a}`] : [])];
    }),
  );
}

afterEach(() => {
  vi.useRealTimers();
  setLayoutEngineFactory(null);
});

describe('wrapping what a group holds', () => {
  it.each([
    ['six groups in one', SIX_IN_ONE],
    ['six groups in none', SIX_IN_NONE],
    ['twelve single nodes', TWELVE_NODES],
    ['a tall joined part among others', TALL],
    ['a tall joined part that leads on below the group', TALL_AND_ON],
    ['a low joined part among others', LOW],
    ['a low joined part that leads on below the group', LOW_AND_ON],
    ['six groups that a node outside leads to', ENTRY],
    ['six groups that a node outside leads to, among single nodes', ENTRY_AND_SINGLES],
    ['six groups between a node above and one below', THROUGH],
    ['a group with lanes among others', WITH_LANES],
    ['three groups with lanes below a tall part', LANED_BELOW_TALL],
    ['single nodes below a tall part', SINGLES_BELOW_TALL],
    ['many groups in a group in another, below a tall part', MANY_IN_INNER],
    ['many groups beside a group of groups, below a tall part', MANY_IN_OUTER],
    ['two groups of groups, one of which gains by rows', ONE_OF_TWO],
  ])('keeps everything in its frame, and edges and labels clear: %s', async (_, board) => {
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(groupFaults(board, sizes, placed)).toEqual([]);
    expect(crossedNames(placed)).toEqual([]);
    expect(crossingsOf(placed.edges)).toBe(0);
    expect(await layout(board, sizes, null)).toEqual(placed);
  });

  it('stands groups that nothing joins on rows, in one group and in none', async () => {
    const inOne = await layout(SIX_IN_ONE, lanedSizes(SIX_IN_ONE), null);
    const inNone = await layout(SIX_IN_NONE, lanedSizes(SIX_IN_NONE), null);

    for (const [placed, whole] of [
      [inOne, frame(inOne, 'system')],
      [inNone, bounds(inNone)],
    ] as const) {
      const frames = NAMES.map((name) => frame(placed, name));
      expectRows(frames);
      expect(off(whole)).toBeLessThan(off(oneRow(frames)));
      expect(off(whole)).toBeLessThan(0.3);
    }
  });

  it('stands single nodes of mixed widths on rows, after the groups', async () => {
    const placed = await layout(TWELVE_NODES, lanedSizes(TWELVE_NODES), null);
    const nodes = [...placed.nodes.values()];
    expectRows(nodes);
    expect(off(frame(placed, 'managed'))).toBeLessThan(off(oneRow(nodes)));

    const board = groupedBoard(['g', 'g/inner'], [], ['g/a', 'g/b', 'inner/c'], []);
    const mixed = await layout(board, lanedSizes(board), null);
    const inner = frame(mixed, 'inner');
    expect(node(mixed, 'a').y).toBeGreaterThan(inner.y + inner.height);
    expect(node(mixed, 'b').y).toBe(node(mixed, 'a').y);
  });

  it('leaves a few small nodes in one row', async () => {
    const board = groupedBoard(['g'], [], ['g/a', 'g/b', 'g/c'], []);

    const placed = await layout(board, lanedSizes(board), null);

    expect(new Set([...placed.nodes.values()].map(({ y }) => y)).size).toBe(1);
  });

  it.each([TALL, TALL_AND_ON])('puts the rest at the right of a tall joined part', async (board) => {
    const placed = await layout(board, lanedSizes(board), null);

    const joined = ['public', 'private'].map((id) => frame(placed, id));
    const right = Math.max(...joined.map(({ x, width }) => x + width));
    const others = [
      ...['stock', 'pay', 'ship', 'notify'].map((id) => frame(placed, id)),
      ...SINGLES.map((id) => node(placed, id)),
    ];
    for (const rect of others) {
      expect(rect.x).toBeGreaterThan(right);
    }
    expectRows(others.slice(0, 4));
    expect(Math.min(...joined.map(({ x }) => x)) - frame(placed, 'vpc').x).toBeLessThan(64);
  });

  it.each([LOW, LOW_AND_ON])('puts the rest below a low joined part', async (board) => {
    const placed = await layout(board, lanedSizes(board), null);

    const web = frame(placed, 'web');
    const others = SINGLES.map((id) => node(placed, id));
    for (const rect of others) {
      expect(rect.y).toBeGreaterThan(web.y + web.height);
    }
    const vpc = frame(placed, 'vpc');
    expect(web.x - vpc.x).toBeLessThan(64);
    expect(Math.min(...others.map(({ x }) => x)) - vpc.x).toBeLessThan(64);
  });

  it('keeps what is outside a group clear of the room for the rest of it', async () => {
    const board = groupedBoard(
      ['g'],
      [],
      ['a', 'g/b', 'c', 'd', ...SINGLES.map((id) => `g/${id}`)],
      ['a>b', 'a>c', 'c>d', 'b>d'],
    );
    const placed = await layout(board, lanedSizes(board), null);

    for (const id of ['a', 'c', 'd']) {
      expect(boxesOverlap(node(placed, id), frame(placed, 'g')), id).toBe(false);
    }
  });

  it('stands groups that a node outside leads to on rows', async () => {
    const six = await layout(SIX_IN_ONE, lanedSizes(SIX_IN_ONE), null);
    const inOneRow = oneRow(NAMES.map((name) => frame(six, name)));
    for (const board of [ENTRY, ENTRY_AND_SINGLES, THROUGH]) {
      const placed = await layout(board, lanedSizes(board), null);

      const frames = NAMES.map((name) => frame(placed, name));
      expect(isOnRows(frames)).toBe(true);
      expect(off(bounds(placed))).toBeLessThan(off(inOneRow));
    }
  });

  it('stands groups with lanes on rows by the shape of their frame, below a tall part', async () => {
    const placed = await layout(LANED_BELOW_TALL, lanedSizes(LANED_BELOW_TALL), null);

    const frames = LANED.map((id) => frame(placed, id));
    expect(isOnRows(frames)).toBe(true);
    expect(off(frame(placed, 'system'))).toBeLessThan(off(oneRow(frames)));
    const { width, height } = bounds(placed);
    expect(width / height).toBeLessThan(1.5);
  });

  it('leaves single nodes side by side below a tall part, in one run', async () => {
    const runs = countRuns();

    const placed = await layout(SINGLES_BELOW_TALL, lanedSizes(SINGLES_BELOW_TALL), null);

    expect(runs()).toBe(1);
    const { width, height } = frame(placed, 'system');
    expect(width / height).toBeGreaterThan(1.5);
    expect(isOnRows(SINGLES.map((id) => node(placed, id)))).toBe(false);
  });

  it('judges a frame and the one around it each by its own shape', async () => {
    const inInner = await layout(MANY_IN_INNER, lanedSizes(MANY_IN_INNER), null);
    const inOuter = await layout(MANY_IN_OUTER, lanedSizes(MANY_IN_OUTER), null);
    const areOnRows = (placed: BoardLayout, ids: string[]) =>
      isOnRows(ids.map((id) => frame(placed, id)));

    expect(areOnRows(inInner, ['a', 'b', 'c', 'd', 'e'])).toBe(true);
    expect(areOnRows(inInner, ['inner', 'p'])).toBe(false);
    expect(areOnRows(inOuter, ['a', 'b'])).toBe(false);
    expect(areOnRows(inOuter, ['inner', 'p', 'q', 'r', 's', 't'])).toBe(true);
  });

  it('puts one of two frames side by side on rows, where rows in both are no better', async () => {
    const placed = await layout(ONE_OF_TWO, lanedSizes(ONE_OF_TWO), null);
    const areOnRows = (ids: string[]) => isOnRows(ids.map((id) => frame(placed, id)));

    expect(areOnRows(IN_LEFT)).toBe(false);
    expect(areOnRows(IN_RIGHT)).toBe(true);
  });

  it('leaves a drawing that is tall already as ELK gives it, in one run', async () => {
    const runs = countRuns();

    const placed = await layout(INFRASTRUCTURE, lanedSizes(INFRASTRUCTURE), null);

    expect(runs()).toBe(1);
    const { width, height } = bounds(placed);
    expect(height).toBeGreaterThan(width);
    expect(node(placed, 'db').y).toBe(node(placed, 'cache').y);
  });

  it('routes an edge from a node to itself, where nothing else joins the node', async () => {
    const board = groupedBoard(['g'], [], ['g/a', 'b'], ['a>a', 'b>b']);

    const placed = await layout(board, lanedSizes(board), null);

    for (const points of placed.edges.values()) {
      expect(points.length).toBeGreaterThan(2);
    }
  });
});

describe('the time a layout with groups takes', () => {
  // Nearly all of the time goes to ELK, so the work handed to it stands for the
  // time, without depending on how busy the machine is. 60 nodes in 12 groups
  // took about a fifth of a second, laying out 184 nodes and frames in 11 runs.
  it('keeps ELK to a run per group and under three times the nodes and frames, for 60 nodes in 12 groups', async () => {
    const board = sixty();
    const sizes: BoardSizes = lanedSizes(board);
    const work = countWork();

    const placed = await layout(board, sizes, null);

    const { runs, nodes } = work();
    expect(runs).toBeLessThanOrEqual(board.groups.length);
    expect(nodes).toBeLessThan(3 * (board.nodes.length + board.groups.length));
    expect(groupFaults(board, sizes, placed)).toEqual([]);
  });

  it('does not grow by a run of ELK for each group', async () => {
    const base = sixty();
    const inner = base.nodes.filter(({ group }) => group !== null);
    const board: Board = {
      ...base,
      edges: inner.map(({ id }, index) => ({
        ...base.edges[0],
        id: `e${index}`,
        from: 'entry',
        to: id,
      })),
    };
    const runs = countRuns();

    const placed = await layout(board, lanedSizes(board), null);

    expect(runs()).toBeLessThan(base.groups.length / 2);
    expect(crossingsOf(placed.edges)).toBe(0);
  });

  it('is limited for all its runs of ELK together', async () => {
    vi.useFakeTimers();
    let runs = 0;
    // Each run alone is well within the limit.
    setLayoutEngineFactory(() => ({
      layout: (graph) => {
        runs += 1;
        return new Promise((resolve) => setTimeout(() => resolve(graph), LAYOUT_TIMEOUT_MS * 0.4));
      },
      terminate: () => {},
    }));

    const run = layout(SIX_IN_ONE, lanedSizes(SIX_IN_ONE), null, { timeLimit: true });
    const outcome = expect(run).rejects.toBeInstanceOf(LayoutTimeoutError);
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMEOUT_MS);
    await outcome;

    expect(runs).toBe(3);
  });
});
