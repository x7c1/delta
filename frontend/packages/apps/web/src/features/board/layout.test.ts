import { describe, expect, it } from 'vitest';
import type { Board, BoardEdge } from '@delta/wire-gen';
import {
  LAYOUT_ENGINE,
  drawingBounds,
  elkLayout,
  keptLayout,
  layout,
  placeLabels,
  previousFromKept,
  type BoardLayout,
  type Point,
  type Rect,
  type Size,
} from './layout';

/** A board from node ids and `from>to` edges, each node labelled by its id. */
function board(ids: string[], edges: string[]): Board {
  return {
    id: 'b-test',
    title: 'Test',
    nodes: ids.map((id) => ({ id, label: id, note: null })),
    edges: edges.map((pair, index): BoardEdge => {
      const [from, to] = pair.split('>');
      return { id: `e-${index}`, from, to, label: null };
    }),
  };
}

function sizes(subject: Board): Map<string, Size> {
  return new Map(
    subject.nodes.map((node, index) => [
      node.id,
      // Varied widths, so placement is not trivially symmetric.
      { width: 80 + (index % 3) * 30, height: 36 },
    ]),
  );
}

/**
 * A chain with two branches, ten nodes: a > b > c > d > e, with c > f > g
 * branching off the middle and a > h > i > j beside the chain.
 */
const CHAIN_AND_BRANCH = board(
  ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
  ['a>b', 'b>c', 'c>d', 'd>e', 'c>f', 'f>g', 'a>h', 'h>i', 'i>j'],
);

/** Nodes whose top-left corner moved by more than `threshold` pixels. */
function moved(before: BoardLayout, after: BoardLayout, threshold: number) {
  return [...before.nodes].filter(([id, rect]) => {
    const next = after.nodes.get(id);
    return (
      next !== undefined &&
      Math.hypot(next.x - rect.x, next.y - rect.y) > threshold
    );
  });
}

describe('layout', () => {
  it('places every node at its size and routes every edge', async () => {
    const subject = CHAIN_AND_BRANCH;
    const measured = sizes(subject);

    const result = await layout(subject, measured, null);

    for (const node of subject.nodes) {
      const rect = result.nodes.get(node.id);
      expect(rect, node.id).toBeDefined();
      expect(rect).toMatchObject(measured.get(node.id) ?? {});
    }
    for (const edge of subject.edges) {
      const route = result.edges.get(edge.id) ?? [];
      expect(route.length, edge.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('lays out top to bottom: an edge’s target sits below its source', async () => {
    const subject = board(['top', 'bottom'], ['top>bottom']);

    const result = await layout(subject, sizes(subject), null);

    const top = result.nodes.get('top');
    const bottom = result.nodes.get('bottom');
    expect(top && bottom && bottom.y > top.y + top.height).toBe(true);
  });

  it('routes edges orthogonally', async () => {
    const result = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    for (const route of result.edges.values()) {
      for (let index = 1; index < route.length; index += 1) {
        const [a, b] = [route[index - 1], route[index]];
        expect(a.x === b.x || a.y === b.y).toBe(true);
      }
    }
  });

  it('keeps the picture when one node is added to a board of ten', async () => {
    const first = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);
    const grown = board(
      CHAIN_AND_BRANCH.nodes.map((node) => node.id).concat('k'),
      CHAIN_AND_BRANCH.edges.map((edge) => `${edge.from}>${edge.to}`).concat('f>k'),
    );

    const second = await layout(grown, sizes(grown), first);

    expect(second.nodes.get('k')).toBeDefined();
    expect(moved(first, second, 8).length).toBeLessThanOrEqual(3);
  });

  it('lays the same board out the same way every time', async () => {
    const one = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);
    const two = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    expect([...two.nodes]).toEqual([...one.nodes]);
  });
});

/** Every horizontal run of a route narrower than 8 px, as `edge id: width`. */
function jogs(edges: ReadonlyMap<string, readonly Point[]>): string[] {
  return [...edges].flatMap(([id, route]) =>
    route.slice(1).flatMap((point, index) => {
      const width = Math.abs(point.x - route[index].x);
      return point.y === route[index].y && width > 0 && width < 8
        ? [`${id}: ${width}`]
        : [];
    }),
  );
}

describe('straightening edge jogs', () => {
  /**
   * A node with five children, one of which also leads to the last: laid out
   * again from its own layout, ELK spreads the edges' ends along `a`'s bottom
   * and leaves `a>f` with a jog of under 2 px.
   */
  const FAN = board(['a', 'b', 'c', 'd', 'e', 'f'], ['a>b', 'a>c', 'a>d', 'a>e', 'c>f', 'a>f']);
  const FAN_SIZES = new Map<string, Size>([
    ['a', { width: 130, height: 36 }],
    ['b', { width: 120, height: 36 }],
    ['c', { width: 60, height: 36 }],
    ['d', { width: 70, height: 36 }],
    ['e', { width: 90, height: 36 }],
    ['f', { width: 120, height: 36 }],
  ]);

  it('leaves no jog narrower than 8 px in a seeded layout, and moves no node', async () => {
    const first = await layout(FAN, FAN_SIZES, null);

    const raw = await elkLayout(FAN, FAN_SIZES, first);
    const result = await layout(FAN, FAN_SIZES, first);

    // ELK's own result has the jog this guards against.
    expect(jogs(raw.edges)).not.toEqual([]);
    expect(jogs(result.edges)).toEqual([]);
    expect([...result.nodes]).toEqual([...raw.nodes]);
  });

  it('changes nothing in a layout without seeds that has no jog', async () => {
    const raw = await elkLayout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);
    expect(jogs(raw.edges)).toEqual([]);

    const result = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    expect(result).toEqual(raw);
  });
});

describe('kept layouts', () => {
  /** A layout through the JSON it is kept as, and back. */
  function roundTrip(placed: BoardLayout): BoardLayout | null {
    return previousFromKept(
      LAYOUT_ENGINE,
      JSON.parse(JSON.stringify(keptLayout(placed))) as unknown,
    );
  }

  it('keeps each node’s rectangle and nothing else', async () => {
    const placed = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    const kept = keptLayout(placed);

    expect(Object.keys(kept)).toEqual(['nodes']);
    expect(Object.keys(kept.nodes).sort()).toEqual(
      CHAIN_AND_BRANCH.nodes.map((node) => node.id).sort(),
    );
    expect(roundTrip(placed)?.nodes).toEqual(placed.nodes);
  });

  it('moves no node when an unchanged board starts from its kept layout', async () => {
    const first = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    const again = await layout(
      CHAIN_AND_BRANCH,
      sizes(CHAIN_AND_BRANCH),
      roundTrip(first),
    );

    expect(moved(first, again, 0.5)).toEqual([]);
  });

  it('ignores a layout kept under another engine', () => {
    expect(previousFromKept('another/1', { nodes: {} })).toBeNull();
  });

  it.each([
    ['not an object', []],
    ['no nodes', {}],
    ['nodes not an object', { nodes: [] }],
    ['a node not a rectangle', { nodes: { a: [0, 0, 10, 10] } }],
    ['a coordinate not a number', { nodes: { a: { x: '0', y: 0, width: 1, height: 1 } } }],
    ['a size below zero', { nodes: { a: { x: 0, y: 0, width: -1, height: 1 } } }],
  ])('ignores a malformed layout: %s', (_, kept) => {
    expect(previousFromKept(LAYOUT_ENGINE, kept)).toBeNull();
  });
});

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

    // Each on its own vertical run, the longest piece no other route shares.
    expect(centre(boxes.get('left'))).toEqual({ x: 20, y: 140 });
    expect(centre(boxes.get('right'))).toEqual({ x: 180, y: 140 });
    // The shared trunk, x = 100 from y 40 to 80, a stroke's width wide.
    const trunk: Rect = { x: 99, y: 40, width: 2, height: 40 };
    for (const box of boxes.values()) {
      expect(overlaps(box, trunk)).toBe(false);
    }
    expect(overlaps(boxes.get('left') as Rect, boxes.get('right') as Rect)).toBe(false);
  });

  it('prefers a free piece the label fits along over a longer one it does not', () => {
    // A horizontal run 30 long (too short for a label 40 wide) and a vertical
    // run 20 long (long enough for one 16 high).
    const edges = new Map([
      ['e', [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['e', size]]));

    expect(centre(boxes.get('e'))).toEqual({ x: 30, y: 10 });
  });

  it('puts the label of a route no other edge touches on that route', () => {
    const edges = new Map([
      ['e', [{ x: 50, y: 40 }, { x: 50, y: 60 }, { x: 150, y: 60 }, { x: 150, y: 100 }]],
      ['apart', [{ x: 400, y: 0 }, { x: 400, y: 300 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['e', size]]));

    // The horizontal run is the longest and fits the label.
    expect(centre(boxes.get('e'))).toEqual({ x: 100, y: 60 });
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
});

describe('drawingBounds', () => {
  it('includes an edge route and its placed label that leave the nodes’ box', () => {
    // Two nodes stacked at x 70..170; the route from one to the other loops
    // out to x = 20 and back, and its label is placed on that loop.
    const placed: BoardLayout = {
      nodes: new Map([
        ['a', { x: 70, y: 0, width: 100, height: 40 }],
        ['b', { x: 70, y: 200, width: 100, height: 40 }],
      ]),
      edges: new Map([
        [
          'e',
          [
            { x: 120, y: 40 },
            { x: 120, y: 60 },
            { x: 20, y: 60 },
            { x: 20, y: 180 },
            { x: 120, y: 180 },
            { x: 120, y: 200 },
          ],
        ],
      ]),
    };
    const labels = placeLabels(placed.edges, new Map([['e', { width: 60, height: 16 }]]));
    // The loop's vertical run, x = 20 from y 60 to 180, is the longest piece (the runs out and back are 100).
    expect(labels.get('e')).toEqual({ x: -10, y: 112, width: 60, height: 16 });

    const bounds = drawingBounds(placed, labels);

    // The label's left edge, 20 - 60 / 2, is the leftmost point drawn.
    expect(bounds).toEqual({ x: -10, y: 0, width: 180, height: 240 });
  });

  it('is the nodes’ box when every route stays inside it', () => {
    const placed: BoardLayout = {
      nodes: new Map([['a', { x: 10, y: 20, width: 30, height: 40 }]]),
      edges: new Map(),
    };

    expect(drawingBounds(placed, new Map())).toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  it('is null for an empty board', () => {
    expect(drawingBounds({ nodes: new Map(), edges: new Map() }, new Map())).toBeNull();
  });
});

describe('the layout boundary', () => {
  it('is the only module of the app that imports elkjs', () => {
    // Every source module of the app, as text (tests aside).
    const sources = import.meta.glob<string>(
      ['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}'],
      { query: '?raw', import: 'default', eager: true },
    );
    const importers = Object.entries(sources)
      .filter(([, text]) => /from\s+['"]elkjs|import\(\s*['"]elkjs/.test(text))
      .map(([path]) => path);

    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(importers).toEqual(['./layout.ts']);
  });
});
