import { afterEach, describe, expect, it } from 'vitest';
import type { Board } from '@delta/wire-gen';
import {
  drawingBounds,
  layout,
  setLayoutEngineFactory,
  type BoardLayout,
  type LayoutEngine,
  type Rect,
} from './layout';
import { placeLabels } from './edgeLabels';
import { layoutGrid } from './laneGrid';
import { crossingsOf } from './laneOrder';
import { faults, isWithin, lanedBoard, lanedSizes } from './laneLayout.testkit';

/**
 * An order through three lanes: `stock` branches to `sorry` and `ship`, and
 * `wait>order` is a step back.
 */
const FLOW = lanedBoard(
  ['customer', 'shop', 'warehouse'],
  [
    'customer/order', 'shop/stock', 'shop/sorry', 'shop/ship', 'warehouse/pick',
    'warehouse/pack', 'warehouse/send', 'customer/wait', 'customer/receive',
  ],
  [
    'order>stock', 'stock>sorry:sold out', 'stock>ship:in stock', 'sorry>wait',
    'wait>order:order again', 'ship>pick', 'pick>pack', 'pack>send', 'send>receive:parcel',
  ],
);

/** Part of a board in lanes; `confirm`, on the grid, has two edges out of it. */
const MIXED = lanedBoard(
  ['web', 'orders', 'payment'],
  [
    'cdn', 'auth', 'library', 'database', 'queue', 'mail', 'web/send', 'orders/create',
    'payment/authorise', 'orders/confirm', 'web/done',
  ],
  [
    'cdn>send', 'auth>create:token', 'library>auth', 'library>cdn', 'send>create:POST',
    'create>authorise:request', 'authorise>confirm:approved', 'confirm>done:201',
    'confirm>database:saves the order', 'confirm>queue', 'queue>mail:sends',
  ],
);

/** Edges across several lanes: over the lanes between them, and past their nodes. */
const ACROSS = lanedBoard(
  ['a', 'b', 'c', 'd'],
  ['a/a0', 'b/b0', 'c/c0', 'd/d0', 'a/a1', 'b/b1', 'c/c1', 'd/d1', 'd/d2'],
  [
    'a0>d0:straight across the lanes', 'a0>b0', 'b0>c0', 'c0>d1', 'd0>a1:back across', 'a1>b1',
    'b1>c1', 'a0>d2:past every step', 'd1>d2',
  ],
);

/** 25 nodes in 5 lanes, with edges drawn from a fixed sequence. */
function generated(): Board {
  let state = 20;
  const next = (below: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
  const pairs = new Set<string>();
  while (pairs.size < 36) {
    const [from, to] = [next(25), next(25)];
    if (from !== to) {
      pairs.add(`n${from}>n${to}`);
    }
  }
  return lanedBoard(
    ['l0', 'l1', 'l2', 'l3', 'l4'],
    Array.from({ length: 25 }, (_, index) => `l${index % 5}/n${index}`),
    [...pairs].map((pair, index) => (index % 3 === 0 ? `${pair}:label ${index}` : pair)),
  );
}

function rect(placed: BoardLayout, id: string): Rect {
  return placed.nodes.get(id) as Rect;
}

describe('the layout of a board with lanes', () => {
  it.each([
    ['a flow with a branch and a step back', FLOW],
    ['nodes in lanes and nodes in none', MIXED],
    ['edges across several lanes', ACROSS],
    ['25 nodes in 5 lanes', generated()],
  ])('keeps nodes in their lanes and edges and labels clear: %s', async (_, board) => {
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(faults(board, sizes, placed)).toEqual([]);
  });

  it('puts each step below the one before it, but for a step back', async () => {
    const placed = await layout(FLOW, lanedSizes(FLOW), null);

    for (const { from, to } of FLOW.edges) {
      const [source, target] = [rect(placed, from), rect(placed, to)];
      if (from === 'wait') {
        expect(target.y + target.height).toBeLessThan(source.y);
      } else {
        expect(target.y, `${from}>${to}`).toBeGreaterThan(source.y + source.height);
      }
    }
    // The two nodes `stock` branches to stand side by side, on one step of one lane.
    const [sorry, ship] = [rect(placed, 'sorry'), rect(placed, 'ship')];
    expect(sorry.y + sorry.height / 2).toBe(ship.y + ship.height / 2);
    expect(sorry.x + sorry.width).toBeLessThan(ship.x);
  });

  it.each([
    ['first', ['nat>internet', 'internet>alb', 'alb>app', 'app>nat']],
    ['third', ['internet>alb', 'alb>app', 'nat>internet', 'app>nat']],
  ])(
    'puts the box a cycle starts from at the top, with the edge back written %s',
    async (_, edges) => {
      const board = lanedBoard(
        ['public', 'private'],
        ['public/internet', 'public/alb', 'private/app', 'public/nat'],
        edges,
      );
      const sizes = lanedSizes(board);

      const placed = await layout(board, sizes, null);

      expect(faults(board, sizes, placed)).toEqual([]);
      const entry = rect(placed, 'internet');
      for (const id of ['alb', 'app', 'nat']) {
        expect(rect(placed, id).y, id).toBeGreaterThan(entry.y + entry.height);
      }
    },
  );

  it('puts the box a cycle starts from above the lanes when it is in none', async () => {
    const board = lanedBoard(
      ['public', 'private'],
      ['internet', 'public/alb', 'private/app', 'public/nat'],
      ['internet>alb', 'alb>app', 'app>nat', 'nat>internet'],
    );
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(faults(board, sizes, placed)).toEqual([]);
    const entry = rect(placed, 'internet');
    for (const id of ['alb', 'app', 'nat']) {
      expect(rect(placed, id).y, id).toBeGreaterThan(entry.y + entry.height);
    }
    for (const lane of placed.lanes.values()) {
      expect(lane.y).toBeGreaterThanOrEqual(entry.y + entry.height);
    }
  });

  it('swaps nodes on one step of a lane where that takes a crossing away', async () => {
    // As FLOW, but `ship`, which leads right, is written before `sorry`, which leads left.
    const nodes = [...FLOW.nodes];
    [nodes[2], nodes[3]] = [nodes[3], nodes[2]];
    const board = { ...FLOW, nodes };
    const sizes = lanedSizes(board);
    expect(crossingsOf(layoutGrid(board, sizes).edges)).toBeGreaterThan(0);

    const placed = await layout(board, sizes, null);

    expect(faults(board, sizes, placed)).toEqual([]);
    expect(crossingsOf(placed.edges)).toBe(0);
    expect(rect(placed, 'sorry').x).toBeLessThan(rect(placed, 'ship').x);
  });

  it('keeps the board’s order of nodes on one step where no other crosses less', async () => {
    for (const [first, last] of [
      ['b', 'c'],
      ['c', 'b'],
    ]) {
      const board = lanedBoard(['one'], ['one/a', `one/${first}`, `one/${last}`], ['a>b', 'a>c']);

      const placed = await layout(board, lanedSizes(board), null);

      expect(rect(placed, first).x).toBeLessThan(rect(placed, last).x);
    }
  });

  it('stacks the nodes of a lane that no edge joins to another node in a lane', async () => {
    const board = lanedBoard(
      ['one', 'two'],
      ['one/a', 'two/b', 'one/c', 'one/d', 'outside'],
      ['d>outside'],
    );
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(faults(board, sizes, placed)).toEqual([]);
    const stack = ['a', 'c', 'd'].map((id) => rect(placed, id));
    const middles = stack.map(({ x, width }) => x + width / 2);
    expect(new Set(middles).size).toBe(1);
    expect(stack[1].y).toBeGreaterThan(stack[0].y + stack[0].height);
    expect(stack[2].y).toBeGreaterThan(stack[1].y + stack[1].height);
    expect(rect(placed, 'b').y).toBe(stack[0].y);
  });

  it('gives a lane with no nodes a band its name fits in', async () => {
    const board = lanedBoard(['full', 'a lane with nothing in it'], ['full/a'], []);
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(faults(board, sizes, placed)).toEqual([]);
    const name = sizes.laneNames.get('a lane with nothing in it');
    const lane = placed.lanes.get('a lane with nothing in it');
    expect(lane?.width).toBeGreaterThanOrEqual(name?.width ?? Infinity);
    expect(placed.lanes.get('full')?.height).toBe(lane?.height);
  });

  it('draws the lanes of a board with no node in one, and with no node at all', async () => {
    const empty = lanedBoard(['one', 'two'], [], []);
    const placed = await layout(empty, lanedSizes(empty), null);
    const bounds = drawingBounds(placed, new Map());
    expect(bounds?.width).toBeGreaterThan(0);
    expect(bounds?.height).toBeGreaterThan(0);

    const outside = lanedBoard(['one', 'two'], ['a', 'b'], ['a>b']);
    const sizes = lanedSizes(outside);
    expect(faults(outside, sizes, await layout(outside, sizes, null))).toEqual([]);
  });

  it('keeps everything in place when a lane is added or gets a longer name', async () => {
    const loose = ['a', 'b', 'c', 'd'];
    const edges = ['a>b', 'a>c', 'c>d', 'd>a'];
    const named = (lanes: string[], nodes: string[], name: string) => {
      const board = lanedBoard([...lanes, 'last'], nodes, edges);
      board.lanes[lanes.length].label = name;
      return board;
    };
    for (const [lanes, nodes] of [
      [[], loose],
      [['one'], loose],
      [['one'], [...loose, 'one/e', 'last/f']],
    ]) {
      const short = named(lanes, nodes, 'x');
      const long = named(lanes, nodes, 'a much longer name than before');
      const before = await layout(short, lanedSizes(short), null);
      const after = await layout(long, lanedSizes(long), before);

      expect(faults(long, lanedSizes(long), after)).toEqual([]);
      for (const id of [...loose, ...lanes]) {
        const placed = (of: BoardLayout) => of.nodes.get(id) ?? of.lanes.get(id);
        expect(placed(after), id).toMatchObject({ x: placed(before)?.x, y: placed(before)?.y });
      }
      expect(after.lanes.get('last')?.x).toBe(before.lanes.get('last')?.x);
      expect(after.lanes.get('last')?.y).toBe(before.lanes.get('last')?.y);
    }
  });

  it('routes an edge from a node in a lane to itself beside it', async () => {
    const board = lanedBoard(['one'], ['one/a', 'one/b'], ['a>b', 'a>a:again']);
    const sizes = lanedSizes(board);

    expect(faults(board, sizes, await layout(board, sizes, null))).toEqual([]);
  });

  it('keeps an edge from a node to itself, and its label, in the lane and level with the node', async () => {
    const board = lanedBoard(
      ['one', 'two', 'three'],
      ['one/a', 'two/b', 'three/c'],
      ['a>b', 'b>b:ask what is missing', 'b>a:approve', 'b>c'],
    );
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(faults(board, sizes, placed)).toEqual([]);
    const lane = placed.lanes.get('two') as Rect;
    const node = placed.nodes.get('b') as Rect;
    const label = placeLabels(placed.edges, sizes.edgeLabels, placed).get('e-1') as Rect;
    expect(isWithin(label, lane)).toBe(true);
    for (const point of placed.edges.get('e-1') ?? []) {
      expect(isWithin({ ...point, width: 0, height: 0 }, lane)).toBe(true);
      expect(point.y).toBeGreaterThan(node.y);
      expect(point.y).toBeLessThan(node.y + node.height);
    }
  });

  it.each([
    ['right, with nothing beside it', ['two/b'], [], 'right'],
    ['right, when its other edges lead left', ['one/a', 'two/b'], ['a>b', 'b>a'], 'right'],
    ['right, when as many lead either way', ['one/a', 'two/b', 'three/c'], ['a>b', 'b>c'], 'right'],
    ['left, when more lead right', ['one/a', 'two/b', 'three/c'], ['a>b', 'b>c', 'c>b'], 'left'],
  ])('puts an edge from a node to itself on the %s', async (_, nodes, edges, side) => {
    const board = lanedBoard(['one', 'two', 'three'], nodes, [...edges, 'b>b:again']);
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(faults(board, sizes, placed)).toEqual([]);
    const node = placed.nodes.get('b') as Rect;
    const [start] = placed.edges.get(`e-${edges.length}`) ?? [];
    expect(start.x).toBe(side === 'left' ? node.x : node.x + node.width);
  });

  it('gives the same result every time, lined up with the one before', async () => {
    const first = await layout(MIXED, lanedSizes(MIXED), null);
    expect(await layout(MIXED, lanedSizes(MIXED), null)).toEqual(first);

    const moved: BoardLayout = {
      nodes: new Map([...first.nodes].map(([id, at]) => [id, { ...at, x: at.x + 64, y: at.y + 32 }])),
      edges: new Map(),
      lanes: new Map(),
      groups: new Map(),
    };
    const again = await layout(MIXED, lanedSizes(MIXED), moved);

    expect(again.nodes).toEqual(moved.nodes);
    for (const [id, lane] of first.lanes) {
      expect(again.lanes.get(id)).toMatchObject({ x: lane.x + 64, y: lane.y + 32 });
    }
  });

  it('takes the lanes into the drawing’s bounds', async () => {
    const placed = await layout(FLOW, lanedSizes(FLOW), null);

    const bounds = drawingBounds(placed, new Map()) as Rect;

    for (const lane of placed.lanes.values()) {
      expect(lane.x).toBeGreaterThanOrEqual(bounds.x);
      expect(lane.x + lane.width).toBeLessThanOrEqual(bounds.x + bounds.width);
      expect(lane.y).toBeGreaterThanOrEqual(bounds.y);
      expect(lane.y + lane.height).toBeLessThanOrEqual(bounds.y + bounds.height);
    }
  });
});

describe('the layout of a board without lanes', () => {
  afterEach(() => {
    setLayoutEngineFactory(null);
  });

  it('gives ELK the board alone, with a box on each edge for its label', async () => {
    const graphs: unknown[] = [];
    setLayoutEngineFactory((): LayoutEngine => ({
      layout: (graph) => {
        graphs.push(structuredClone(graph));
        return Promise.resolve(graph);
      },
      terminate: () => {},
    }));
    const board = lanedBoard([], ['a', 'b'], ['a>b:a label']);

    const placed = await layout(board, lanedSizes(board), null);

    expect(placed.lanes.size).toBe(0);
    expect(graphs).toEqual([
      {
        id: 'root',
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': 'DOWN',
          'elk.edgeRouting': 'ORTHOGONAL',
          'elk.padding': '[top=16,left=16,bottom=16,right=16]',
          'elk.spacing.nodeNode': '32',
          'elk.spacing.edgeNode': '16',
          'elk.layered.spacing.nodeNodeBetweenLayers': '24',
          'elk.layered.spacing.edgeNodeBetweenLayers': '12',
        },
        children: [
          { id: 'a', width: 70, height: 40 },
          { id: 'b', width: 100, height: 40 },
        ],
        edges: [
          {
            id: 'e-0',
            sources: ['a'],
            targets: ['b'],
            labels: [
              {
                id: 'label:e-0',
                text: 'e-0',
                // The label, 56 px wide, with room for its comment badge and clearance either side.
                width: 73,
                height: 20,
                layoutOptions: {
                  'elk.edgeLabels.inline': 'true',
                  'elk.edgeLabels.placement': 'CENTER',
                  'elk.layered.edgeLabels.centerLabelPlacementStrategy': 'TAIL_LAYER',
                },
              },
            ],
          },
        ],
      },
    ]);
  });
});
