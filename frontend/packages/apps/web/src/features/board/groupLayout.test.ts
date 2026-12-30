import { afterEach, describe, expect, it } from 'vitest';
import type { Board } from '@delta/wire-gen';
import { placeLabels } from './edgeLabels';
import {
  crossedNames,
  groupedBoard,
  groupFaults,
  INFRASTRUCTURE,
  LANES_BESIDE_GROUP,
  LANES_IN_GROUP,
  MODULES,
  TWO_GRIDS,
} from './groupLayout.testkit';
import { isWithin, lanedBoard, lanedSizes } from './laneLayout.testkit';
import {
  drawingBounds,
  layout,
  setLayoutEngineFactory,
  type BoardLayout,
  type Rect,
} from './layout';
import { MAX_TEXT_WIDTH } from './measure';

/** A board of `depth` groups, each in the one before, with a chain of nodes through them. */
function deep(depth: number): Board {
  const at = Array.from({ length: depth }, (_, index) => index);
  return groupedBoard(
    at.map((index) => (index === 0 ? 'g0' : `g${index - 1}/g${index}`)).reverse(),
    [],
    at.map((index) => `g${index}/n${index}`),
    at.slice(1).map((index) => `n${index - 1}>n${index}`),
  );
}

function frame(placed: BoardLayout, id: string): Rect {
  return placed.groups.get(id)?.frame as Rect;
}

function rect(placed: BoardLayout, id: string): Rect {
  return placed.nodes.get(id) as Rect;
}

describe('the layout of a board with groups', () => {
  it.each([
    ['two subnets in a VPC, and an edge back up', INFRASTRUCTURE],
    ['modules in groups two deep', MODULES],
    ['lanes in a group, beside an empty group and an empty lane', LANES_IN_GROUP],
    ['two groups of lanes, with edges both ways', TWO_GRIDS],
    ['lanes in no group, beside a group', LANES_BESIDE_GROUP],
    ['groups six deep, the inner ones listed first', deep(6)],
  ])('keeps everything in its frame, and edges and labels clear: %s', async (_, board) => {
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(groupFaults(board, sizes, placed)).toEqual([]);
    expect(crossedNames(placed)).toEqual([]);
  });

  it('reads down from the node nothing points at, only the edge that leads back going up', async () => {
    const placed = await layout(INFRASTRUCTURE, lanedSizes(INFRASTRUCTURE), null);

    const user = rect(placed, 'user');
    for (const [id, other] of placed.nodes) {
      if (id !== 'user') {
        expect(other.y, id).toBeGreaterThan(user.y + user.height);
      }
    }
    const [upper, lower] = [frame(placed, 'public'), frame(placed, 'private')];
    expect(lower.y).toBeGreaterThan(upper.y + upper.height);
    for (const { id, from, to } of INFRASTRUCTURE.edges) {
      const route = placed.edges.get(id) ?? [];
      const down = (route.at(-1)?.y ?? 0) > route[0].y;
      expect(down, `${from}>${to}`).toBe(!(from === 'app' && to === 'nat'));
    }
  });

  it('puts the box a cycle starts from at the top of lanes in a group, the edge back written first', async () => {
    const board = groupedBoard(
      ['vpc'],
      ['vpc/public', 'vpc/private'],
      ['public/internet', 'public/alb', 'private/app', 'public/nat'],
      ['nat>internet', 'internet>alb', 'alb>app', 'app>nat'],
    );
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(groupFaults(board, sizes, placed)).toEqual([]);
    const entry = rect(placed, 'internet');
    for (const id of ['alb', 'app', 'nat']) {
      expect(rect(placed, id).y, id).toBeGreaterThan(entry.y + entry.height);
    }
  });

  it.each([
    ['last', ['internet>alb', 'alb>app', 'app>nat', 'nat>internet']],
    ['first', ['nat>internet', 'internet>alb', 'alb>app', 'app>nat']],
  ])(
    'puts the box a cycle starts from at the top of nested groups, the edge back written %s',
    async (_, edges) => {
      const board = groupedBoard(
        ['vpc', 'vpc/public', 'vpc/private'],
        [],
        ['public/internet', 'public/alb', 'private/app', 'public/nat'],
        edges,
      );
      const sizes = lanedSizes(board);

      const placed = await layout(board, sizes, null);

      expect(groupFaults(board, sizes, placed)).toEqual([]);
      const entry = rect(placed, 'internet');
      for (const id of ['alb', 'app', 'nat']) {
        expect(rect(placed, id).y, id).toBeGreaterThan(entry.y + entry.height);
      }
    },
  );

  it('puts the box a cycle starts from at the top when more edges lead back into its group', async () => {
    // `app` leads into `public` four times and out of it once, so ordering the
    // two groups by those edges alone would put `private` on top.
    const board = groupedBoard(
      ['public', 'private'],
      [],
      ['public/internet', 'public/alb', 'private/app', 'public/logs', 'public/cache'],
      ['internet>alb', 'alb>app', 'app>internet', 'app>alb', 'app>logs', 'app>cache'],
    );
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(groupFaults(board, sizes, placed)).toEqual([]);
    const entry = rect(placed, 'internet');
    for (const id of ['alb', 'app']) {
      expect(rect(placed, id).y, id).toBeGreaterThan(entry.y + entry.height);
    }
  });

  it('places a node, a lane, a group and an edge that share an id', async () => {
    const board = groupedBoard(
      ['vpc', 'vpc/data'],
      ['vpc/vpc', 'vpc/data-lane'],
      ['data/data', 'data-lane/vpc', 'web'],
      ['web>vpc:in', 'vpc>data'],
    );
    board.edges[0].id = 'vpc';
    board.edges[1].id = 'data';
    // `groupedBoard` finds a node's lane by id; this one is in the lane `vpc`.
    board.nodes[1].lane = 'vpc';
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect([...placed.nodes.keys()]).toEqual(['data', 'vpc', 'web']);
    expect([...placed.lanes.keys()]).toEqual(['vpc', 'data-lane']);
    expect([...placed.groups.keys()]).toEqual(['vpc', 'data']);
    expect([...placed.edges.keys()]).toEqual(['vpc', 'data']);
    expect(groupFaults(board, sizes, placed)).toEqual([]);
  });

  it('routes an edge from a node to itself: in a lane, directly in a group, and in neither', async () => {
    const board = groupedBoard(
      ['one', 'two'],
      ['one/lane'],
      ['lane/a', 'two/b', 'c'],
      ['a>a:again', 'b>b', 'c>c', 'c>b', 'b>a'],
    );

    const placed = await layout(board, lanedSizes(board), null);

    for (const { id, from } of board.edges.slice(0, 3)) {
      const points = placed.edges.get(id) ?? [];
      expect(points.length, from).toBeGreaterThan(2);
      for (const { x, y } of [points[0], points[points.length - 1]]) {
        expect(isWithin({ x, y, width: 0, height: 0 }, rect(placed, from)), from).toBe(true);
      }
      // It comes back in above where it left, so that it reads as going back.
      expect(points[0].y, from).toBeGreaterThan(points[points.length - 1].y);
    }
  });

  it('keeps the label of an edge from a node to itself off what stands beside the node', async () => {
    const board = groupedBoard(
      ['one'],
      [],
      ['one/a', 'one/b', 'one/c', 'one/d'],
      ['a>a:try again when it fails', 'b>b:wait', 'c>d', 'd>d:and once more'],
    );
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(groupFaults(board, sizes, placed)).toEqual([]);
    for (const label of placeLabels(placed.edges, sizes.edgeLabels, placed).values()) {
      expect(isWithin(label, frame(placed, 'one'))).toBe(true);
    }
  });

  it('gives the same result every time, moved as a whole onto the one before', async () => {
    const board = LANES_IN_GROUP;
    const sizes = lanedSizes(board);
    const first = await layout(board, sizes, null);
    expect(await layout(board, sizes, null)).toEqual(first);

    const moved = {
      ...first,
      nodes: new Map(
        [...first.nodes].map(([id, at]) => [id, { ...at, x: at.x + 64, y: at.y + 32 }]),
      ),
    };
    const again = await layout(board, sizes, moved);

    for (const [id, { frame, name }] of first.groups) {
      const after = again.groups.get(id);
      expect(after?.frame.x).toBeCloseTo(frame.x + 64, 6);
      expect(after?.frame.y).toBeCloseTo(frame.y + 32, 6);
      expect(after?.name.x).toBeCloseTo(name.x + 64, 6);
      expect(after?.name.y).toBeCloseTo(name.y + 32, 6);
    }
  });

  it('makes a frame as wide as its name needs: an empty one, and one that holds less', async () => {
    const board = groupedBoard(['empty', 'full'], [], ['full/a', 'b'], []);
    const sizes = lanedSizes(board);
    // The widest a name is measured as: a longer one is cut short.
    const name = { width: MAX_TEXT_WIDTH, height: 20 };
    const wide = { ...sizes, groupNames: new Map([['empty', name], ['full', name]]) };

    const placed = await layout(board, wide, null);

    expect(groupFaults(board, wide, placed)).toEqual([]);
    for (const id of ['empty', 'full']) {
      expect(frame(placed, id).width, id).toBeGreaterThan(MAX_TEXT_WIDTH);
      expect(frame(placed, id).width, id).toBeLessThan(MAX_TEXT_WIDTH + 40);
      expect(frame(placed, id).height, id).toBeLessThan(120);
    }
    // A short name leaves an empty frame large enough to see.
    const small = frame(await layout(board, sizes, null), 'empty');
    expect(small.width).toBeGreaterThan(100);
    expect(small.height).toBeGreaterThan(40);
  });

  it('draws the frames of a board with no node, within the drawing’s bounds', async () => {
    const board = groupedBoard(['outer', 'outer/inner', 'beside'], ['inner/lane'], [], []);
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    expect(groupFaults(board, sizes, placed)).toEqual([]);
    const bounds = drawingBounds(placed, new Map()) as Rect;
    for (const id of ['outer', 'beside']) {
      expect(isWithin(frame(placed, id), bounds)).toBe(true);
    }
  });
});

describe('the layout of a board without groups', () => {
  afterEach(() => {
    setLayoutEngineFactory(null);
  });

  it('gives ELK a board with lanes as one flat graph, the lanes one node of it', async () => {
    const graphs: { layoutOptions?: object; children?: object[]; edges?: object[] }[] = [];
    setLayoutEngineFactory(() => ({
      layout: (graph) => {
        graphs.push(structuredClone(graph));
        return Promise.resolve(graph);
      },
      terminate: () => {},
    }));
    const board = lanedBoard(['one'], ['one/a', 'b'], ['b>a']);

    const placed = await layout(board, lanedSizes(board), null);

    expect(placed.groups.size).toBe(0);
    expect(graphs).toHaveLength(1);
    expect(graphs[0].layoutOptions).toEqual({
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.padding': '[top=16,left=16,bottom=16,right=16]',
      'elk.spacing.nodeNode': '32',
      'elk.spacing.edgeNode': '16',
      'elk.layered.spacing.nodeNodeBetweenLayers': '56',
      'elk.layered.spacing.edgeNodeBetweenLayers': '16',
    });
    expect(graphs[0].children).toMatchObject([
      { id: 'b', width: 100, height: 40 },
      { id: '\u0000lanes', ports: [{ id: '\u0000port:e-0', y: 0 }] },
    ]);
    expect(graphs[0].edges).toEqual([{ id: 'e-0', sources: ['b'], targets: ['\u0000port:e-0'] }]);
  });
});
