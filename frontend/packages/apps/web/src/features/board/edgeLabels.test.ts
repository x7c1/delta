import { describe, expect, it } from 'vitest';
import { placeLabels } from './edgeLabels';
import { groupedBoard } from './groupLayout.testkit';
import { boxesOverlap, lanedBoard, lanedSizes } from './laneLayout.testkit';
import { layout, type Point, type Rect } from './layout';
import { segmentsOf, type Piece } from './pieces';

/** Whether `box` hides some of the segment. */
function hidden(box: Rect, { from, to }: Piece): boolean {
  return (
    Math.max(from.x, to.x) > box.x &&
    Math.min(from.x, to.x) < box.x + box.width &&
    Math.max(from.y, to.y) > box.y &&
    Math.min(from.y, to.y) < box.y + box.height
  );
}

describe('placeLabels', () => {
  /** Whether two boxes overlap; boxes that only touch do not. */
  function overlaps(a: Rect, b: Rect): boolean {
    return (
      a.x < b.x + b.width &&
      b.x < a.x + a.width &&
      a.y < b.y + b.height &&
      b.y < a.y + a.height
    );
  }
  const centre = (box: Rect | undefined) =>
    box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const size = { width: 40, height: 16 };

  it('keeps labels off the trunk two edges share, each on its own segments', () => {
    // Both leave (100, 40) down a shared trunk to y = 80, then part left and
    // right and go down to their targets at y = 200.
    const edges = new Map([
      ['left', [
        { x: 100, y: 40 }, { x: 100, y: 80 }, { x: 20, y: 80 }, { x: 20, y: 200 },
      ]],
      ['right', [
        { x: 100, y: 40 }, { x: 100, y: 80 }, { x: 180, y: 80 }, { x: 180, y: 200 },
      ]],
    ]);

    const boxes = placeLabels(edges, new Map([['left', size], ['right', size]]));

    // Each on its own run across, as near the start as leaves 12 px of the run seen.
    expect(centre(boxes.get('left'))).toEqual({ x: 68, y: 80 });
    expect(centre(boxes.get('right'))).toEqual({ x: 132, y: 80 });
    // The shared trunk, x = 100 from y 40 to 80, a stroke's width wide.
    const trunk: Rect = { x: 99, y: 40, width: 2, height: 40 };
    for (const box of boxes.values()) {
      expect(overlaps(box, trunk)).toBe(false);
    }
    expect(overlaps(boxes.get('left') as Rect, boxes.get('right') as Rect)).toBe(false);
  });

  it('slides a label along its piece off one placed before it', () => {
    // Two horizontal runs 6 apart: both labels' places, at the runs' middles,
    // would overlap.
    const edges = new Map([
      ['upper', [{ x: 0, y: 80 }, { x: 200, y: 80 }]],
      ['lower', [{ x: 0, y: 86 }, { x: 200, y: 86 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['upper', size], ['lower', size]]));

    expect(centre(boxes.get('upper'))).toEqual({ x: 100, y: 80 });
    const lower = boxes.get('lower') as Rect;
    expect(overlaps(lower, boxes.get('upper') as Rect)).toBe(false);
    // Still on its own run, as near the middle as it can be.
    expect(lower.y + lower.height / 2).toBe(86);
    expect(Math.abs(lower.x + lower.width / 2 - 100)).toBeLessThanOrEqual(44);
  });

  it('tries the other free pieces when its own is taken, and overlaps only when all are', () => {
    // `b`'s longest run lies just under `a`'s, whose label takes every place
    // along it; its shorter vertical run is free.
    const edges = new Map([
      ['a', [{ x: 0, y: 0 }, { x: 60, y: 0 }]],
      ['b', [{ x: 0, y: 4 }, { x: 60, y: 4 }, { x: 60, y: 44 }]],
      ['c', [{ x: 200, y: 0 }, { x: 240, y: 0 }]],
      ['d', [{ x: 200, y: 2 }, { x: 240, y: 2 }]],
    ]);
    const sizes = new Map([['a', size], ['b', size], ['c', size], ['d', size]]);

    const boxes = placeLabels(edges, sizes);

    expect(overlaps(boxes.get('a') as Rect, boxes.get('b') as Rect)).toBe(false);
    expect(centre(boxes.get('b'))).toEqual({ x: 60, y: 24 });
    // `d` has nowhere else to go, so it takes its own place over `c`'s label.
    expect(centre(boxes.get('d'))).toEqual({ x: 220, y: 2 });
  });

  describe('on a board with groups', () => {
    // An edge down through the frame's top at y = 20; the first place on it is at y = 20.
    const edges = new Map([['e', [{ x: 50, y: 0 }, { x: 50, y: 100 }]]]);
    const frame = { x: 0, y: 20, width: 200, height: 220 };
    const placedWith = (name: Rect, around: Rect = frame) =>
      placeLabels(edges, new Map([['e', size]]), {
        nodes: new Map(),
        lanes: new Map(),
        groups: new Map([['g', { frame: around, name }]]),
      }).get('e') as Rect;
    const beside = { x: 100, y: 44, width: 40, height: 20 };

    it('leaves a label near the start when that is clear of names and borders', () => {
      expect(centre(placedWith(beside, { ...frame, y: 40 }))).toEqual({ x: 50, y: 20 });
    });

    it('moves a label off a frame’s border', () => {
      expect(centre(placedWith(beside))).toEqual({ x: 50, y: 28 });
    });

    it('moves a label off a group’s name, and over it only when nothing else is left', () => {
      const name = { x: 40, y: 10, width: 40, height: 20 };
      expect(centre(placedWith(name, { ...frame, y: 0 }))).toEqual({ x: 50, y: 40 });
      const whole = { ...frame, y: 0 };
      expect(centre(placedWith(whole, whole))).toEqual({ x: 50, y: 50 });
    });
  });

  it('prefers a free piece the label fits along over a longer one it does not', () => {
    // A horizontal run 30 long (too short for a label 40 wide) and a vertical
    // run 20 long (long enough for one 16 high).
    const edges = new Map([
      ['e', [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['e', size]]));

    expect(centre(boxes.get('e'))).toEqual({ x: 30, y: 8 });
  });

  it('puts the label of a route no other edge touches on that route', () => {
    const edges = new Map([
      ['e', [{ x: 50, y: 40 }, { x: 50, y: 60 }, { x: 150, y: 60 }, { x: 150, y: 100 }]],
      ['apart', [{ x: 400, y: 0 }, { x: 400, y: 300 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['e', size]]));

    // The first run is too short to be seen on both sides of the label.
    expect(centre(boxes.get('e'))).toEqual({ x: 82, y: 60 });
    expect(boxes.has('apart')).toBe(false);
  });

  it('falls back to the last segment when the whole route is shared', () => {
    // `short` runs entirely along `long`, within a pixel of it.
    const edges = new Map([
      ['short', [{ x: 10, y: 0 }, { x: 10, y: 50 }, { x: 60, y: 50 }]],
      ['long', [{ x: 10.5, y: -10 }, { x: 10.5, y: 50.5 }, { x: 100, y: 50.5 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['short', size]]));

    expect(centre(boxes.get('short'))).toEqual({ x: 35, y: 50 });
  });

  it('puts a label where it covers no other edge, further along when need be', () => {
    // `other` runs down beside the first 60 px of `e`, too near for a label there.
    const edges = new Map([
      ['e', [{ x: 0, y: 0 }, { x: 0, y: 200 }]],
      ['other', [{ x: 15, y: 0 }, { x: 15, y: 60 }, { x: 90, y: 60 }]],
    ]);

    const box = placeLabels(edges, new Map([['e', size]])).get('e') as Rect;

    expect(box.x).toBe(-20);
    // Clear of the corner at y = 60 by 4 px, at the first step that is.
    expect(box.y).toBeGreaterThanOrEqual(64);
    expect(box.y).toBeLessThan(68);
  });

  it('puts a label off the nodes', () => {
    const edges = new Map([['e', [{ x: 0, y: 0 }, { x: 0, y: 200 }]]]);
    const nodes = new Map([['n', { x: 10, y: 0, width: 50, height: 80 }]]);

    const boxes = placeLabels(edges, new Map([['e', size]]), {
      nodes,
      lanes: new Map(),
      groups: new Map(),
    });

    expect((boxes.get('e') as Rect).y).toBeGreaterThanOrEqual(82);
  });
});

describe('the label of an edge from a node to itself', () => {
  const LOOPS = ['a>a:try again when it fails', 'a>b:next', 'b>b:wait'];

  it.each([
    ['on a plain board', lanedBoard([], ['a', 'b'], LOOPS)],
    ['in a group', groupedBoard(['g'], [], ['g/a', 'g/b'], LOOPS)],
    ['twice on one node', lanedBoard([], ['a', 'b'], [...LOOPS, 'a>a:once more'])],
    ['in a lane', lanedBoard(['one', 'two'], ['one/a', 'two/b'], LOOPS)],
    ['twice in a lane', lanedBoard(['one'], ['one/a', 'one/b'], [...LOOPS, 'a>a:once more'])],
    ['side by side in a lane', lanedBoard(['one'], ['one/c', 'one/a', 'one/b'], ['c>a', 'c>b', 'a>a:again', 'b>b:wait'])],
  ])('covers no node, no other label and no other edge: %s', async (_, board) => {
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    const labels = [...placeLabels(placed.edges, sizes.edgeLabels, placed)];
    expect(labels).toHaveLength(sizes.edgeLabels.size);
    for (const [id, box] of labels) {
      for (const [node, rect] of placed.nodes) {
        expect(boxesOverlap(box, rect), `${id} on ${node}`).toBe(false);
      }
      for (const [other, theirs] of labels) {
        expect(other !== id && boxesOverlap(box, theirs), `${id} on ${other}`).toBe(false);
      }
      for (const [other, points] of placed.edges) {
        const isCovered = segmentsOf(points).some((piece) => hidden(box, piece));
        expect(other !== id && isCovered, `${id} on ${other}`).toBe(false);
      }
    }
  });

  it.each([
    ['on a plain board', lanedBoard([], ['a'], ['a>a:try again'])],
    ['in a lane', lanedBoard(['one'], ['one/a'], ['a>a:try again'])],
  ])('stands beside the edge, on the side away from the node: %s', async (_, board) => {
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    const box = placeLabels(placed.edges, sizes.edgeLabels, placed).get('e-0') as Rect;
    const route = placed.edges.get('e-0') as Point[];
    expect(box.x + box.width).toBe(Math.min(...route.map(({ x }) => x)) - 4);
  });
});

describe('the room a layout keeps for labels', () => {
  /** The labels that cover another edge, or too much of their own to see it on both sides. */
  function unclear(edges: ReadonlyMap<string, readonly Point[]>, labels: ReadonlyMap<string, Rect>) {
    return [...labels].flatMap(([id, box]) => {
      const covered = [...edges].filter(
        ([other, points]) => other !== id && segmentsOf(points).some((piece) => hidden(box, piece)),
      );
      const own = segmentsOf(edges.get(id) ?? []).filter((piece) => hidden(box, piece));
      const isSeen = own.some(({ from, to }) =>
        from.y === to.y
          ? Math.min(from.x, to.x) <= box.x - 12 && Math.max(from.x, to.x) >= box.x + box.width + 12
          : Math.min(from.y, to.y) <= box.y - 12 && Math.max(from.y, to.y) >= box.y + box.height + 12,
      );
      return [...covered.map(([other]) => `${id} covers ${other}`), ...(isSeen ? [] : [`${id} hides its own edge`])];
    });
  }

  const FAN = lanedBoard(
    [],
    ['web', 'batch', 'admin', 'order', 'stock', 'pay', 'ship', 'mail', 'point', 'audit', 'bi'],
    [
      'web>order:send an order', 'batch>order:retry', 'admin>order:cancel',
      'order>stock:reserve the stock', 'order>pay:charge', 'order>ship:dispatch',
      'order>mail:confirm the order', 'order>point:grant', 'order>audit:record',
      'ship>mail:tell it is sent', 'pay>order:the result', 'audit>bi:hourly', 'order>bi:sales',
    ],
  );
  const NETWORK = groupedBoard(
    ['cloud', 'cloud/vpc', 'vpc/public', 'vpc/private'],
    [],
    ['user', 'payment', 'public/alb', 'public/nat', 'private/api', 'private/worker', 'private/db', 'cloud/queue', 'cloud/files'],
    [
      'user>alb:HTTPS', 'alb>api', 'api>db:save the order', 'api>queue:enqueue',
      'queue>worker:take', 'worker>db:update the state', 'worker>files:put the receipt',
      'worker>nat', 'nat>payment:ask to pay',
    ],
  );

  it.each([
    ['one node with many edges', FAN],
    ['groups one in another', NETWORK],
  ])('leaves no label over another edge, and each edge seen beside its own: %s', async (_, board) => {
    const sizes = lanedSizes(board);

    const placed = await layout(board, sizes, null);

    const labels = placeLabels(placed.edges, sizes.edgeLabels, placed);
    expect(labels.size).toBe(sizes.edgeLabels.size);
    expect(unclear(placed.edges, labels)).toEqual([]);
  });

  it('puts the label of a long edge by the node it leaves', async () => {
    const sizes = lanedSizes(NETWORK);
    const placed = await layout(NETWORK, sizes, null);
    const labels = placeLabels(placed.edges, sizes.edgeLabels, placed);

    const id = NETWORK.edges.find(({ from }) => from === 'nat')?.id as string;
    const label = labels.get(id) as Rect;
    const [nat, payment] = ['nat', 'payment'].map((node) => placed.nodes.get(node) as Rect);
    expect(label.y - nat.y).toBeLessThan(payment.y - label.y);
  });

  it('keeps nodes apart as it does without labels where an edge has none', async () => {
    const heights = async (edges: string[]) => {
      const board = lanedBoard([], ['a', 'b', 'c'], edges);
      const { nodes } = await layout(board, lanedSizes(board), null);
      return (nodes.get('c') as Rect).y - (nodes.get('b') as Rect).y;
    };

    expect(await heights(['a>b:named', 'b>c'])).toBe(await heights(['a>b', 'b>c']));
  });
});
