import Elk from 'elkjs/lib/elk.bundled.js';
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

/** Count the runs of ELK from here on. */
function countRuns(): () => number {
  const elk = new Elk();
  let runs = 0;
  setLayoutEngineFactory(() => ({
    layout: (graph) => {
      runs += 1;
      return elk.layout(graph);
    },
    terminate: () => {},
  }));
  return () => runs;
}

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
      const lowest = Math.min(...frames.map(({ y, height }) => y + height));
      expect(frames.some(({ y }) => y > lowest)).toBe(true);
      expect(off(bounds(placed))).toBeLessThan(off(inOneRow));
    }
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
  it('is well within a second for 60 nodes in 12 groups', async () => {
    const board = sixty();
    const sizes: BoardSizes = lanedSizes(board);
    await layout(board, sizes, null);

    const start = performance.now();
    const placed = await layout(board, sizes, null);

    expect(performance.now() - start).toBeLessThan(1_000);
    expect(groupFaults(board, sizes, placed)).toEqual([]);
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
