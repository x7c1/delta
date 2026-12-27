import type { Point, Rect, Size } from './geometry';
import type { PlacedGraph } from './graph';

/** Standing blocks on rows, broken where what is around them gets the best shape. */

/** The ratio of width to height that a drawing, or a frame, is brought as near to as it can be. */
const RATIO = 3 / 2;
/** What fits in one row this wide is not broken, px, so that a few small nodes stay side by side. */
const UNBROKEN_WIDTH = 400;

/** Something laid out on its own: its size, and what is in it, from its top-left corner. */
export interface Block extends Size, PlacedGraph {}

/** The space between two blocks: `x` in a row, `y` between two rows. */
export type Gap = Point;

/** The size that goes around contents of a given size. */
export type Around = (inner: Size) => Size;

/** Blocks from left to right, their tops level. */
export interface Row<T extends Size> extends Size {
  blocks: T[];
}

/** Rows from top to bottom, and the size of them all. */
export interface Rows<T extends Size> extends Size {
  rows: Row<T>[];
}

/** How far a shape is from {@link RATIO}, 0 at it: the same for twice as wide as for twice as high. */
export function misshape({ width, height }: Size): number {
  return Math.abs(Math.log(width / height / RATIO));
}

export function isTooWide({ width, height }: Size): boolean {
  return width / height > RATIO;
}

/** The rows of `sections` whose surroundings come nearest to {@link RATIO}. */
export function bestRows<T extends Size>(
  sections: readonly (readonly T[])[],
  gap: Gap,
  around: Around,
): Rows<T> {
  return cheapest(rowChoices(sections, gap), (rows) => misshape(around(rows)));
}

/**
 * The first of `choices`, of which there is at least one, with the least cost.
 * Costs that differ only by rounding count as equal.
 */
export function cheapest<T>(choices: Iterable<T>, costOf: (choice: T) => number): T {
  let best: { choice: T; cost: number } | undefined;
  for (const choice of choices) {
    const cost = costOf(choice);
    if (best === undefined || cost < best.cost - 1e-9) {
      best = { choice, cost };
    }
  }
  if (best === undefined) {
    throw new Error('nothing to choose from');
  }
  return best.choice;
}

/**
 * Every way to stand `sections` on rows of one greatest width, the narrowest
 * first. The blocks keep their order, and each section starts a row.
 */
export function* rowChoices<T extends Size>(
  sections: readonly (readonly T[])[],
  gap: Gap,
): Generator<Rows<T>> {
  let limit: number | undefined = 0;
  while (limit !== undefined) {
    const filled: Row<T>[][] = [];
    for (const blocks of sections) {
      filled.push(fillRows(blocks, limit, gap));
    }
    const rows = filled.flat();
    yield {
      rows,
      width: Math.max(...rows.map((row) => row.width)),
      height: rows.reduce((sum, row) => sum + row.height, 0) + gap.y * (rows.length - 1),
    };
    limit = nextLimit(filled, gap);
  }
}

/** `blocks` on rows as full as `limit` lets them be; one wider than it has a row to itself. */
function fillRows<T extends Size>(blocks: readonly T[], limit: number, gap: Gap): Row<T>[] {
  const whole = blocks.reduce((sum, block) => sum + block.width + gap.x, -gap.x);
  const widest = whole <= UNBROKEN_WIDTH ? whole : limit;
  const rows: Row<T>[] = [];
  for (const block of blocks) {
    const row = rows.at(-1);
    if (row !== undefined && row.width + gap.x + block.width <= widest) {
      row.blocks.push(block);
      row.width += gap.x + block.width;
      row.height = Math.max(row.height, block.height);
    } else {
      rows.push({ blocks: [block], width: block.width, height: block.height });
    }
  }
  return rows;
}

/** The least width at which a row takes in the first block of the next; none when each section is one row. */
function nextLimit<T extends Size>(filled: readonly Row<T>[][], gap: Gap): number | undefined {
  const wider = filled.flatMap((rows) =>
    rows.slice(1).map((row, index) => rows[index].width + gap.x + row.blocks[0].width),
  );
  return wider.length === 0 ? undefined : Math.min(...wider);
}

/** `rows` as one block, with everything in it. */
export function stacked({ rows, width, height }: Rows<Block>, gap: Gap): Block {
  const all: Block = { width, height, nodes: new Map(), edges: new Map() };
  let y = 0;
  for (const row of rows) {
    let x = 0;
    for (const block of row.blocks) {
      putInto(all, block, { x, y });
      x += block.width + gap.x;
    }
    y += row.height + gap.y;
  }
  return all;
}

/** Add what is in `block` to `into`, the block's top-left corner at `at`. */
export function putInto(into: PlacedGraph, block: PlacedGraph, at: Point): void {
  const move = <T extends Point>(item: T): T => ({ ...item, x: item.x + at.x, y: item.y + at.y });
  for (const [id, rect] of block.nodes) {
    into.nodes.set(id, move(rect));
  }
  for (const [id, points] of block.edges) {
    into.edges.set(id, points.map(move));
  }
}

/** The least rectangle around `rects`, of which there is at least one, and `points`. */
export function boundsOf(rects: readonly Rect[], points: readonly Point[] = []): Rect {
  const x = Math.min(...rects.map((rect) => rect.x), ...points.map((point) => point.x));
  const y = Math.min(...rects.map((rect) => rect.y), ...points.map((point) => point.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width), ...points.map((point) => point.x));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height), ...points.map((point) => point.y));
  return { x, y, width: right - x, height: bottom - y };
}
