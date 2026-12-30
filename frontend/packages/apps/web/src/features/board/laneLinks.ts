import type { Board } from '@delta/wire-gen';
import type { Size } from './geometry';
import type { BoardSizes, Cell } from './laneCells';
import { freePlace, type TrackLine } from './laneTracks';

/**
 * The lines each edge of a lane grid runs along (see `laneGrid.ts`): down the
 * lane it leaves, down a gutter, and down the lane it enters, and where across
 * its lane each line down a lane runs. Where the lanes, gutters and gaps are
 * is decided after, by `laneColumns.ts` and `laneRows.ts`.
 */

/** The space between the ends of two edges on one side of a node, px. */
const END_SPREAD = 14;
/** How close to the end of a node's side an edge may end, px. */
const SIDE_MARGIN = 8;

/** A part of an edge that runs down a lane, over the gaps `from` to `to`. */
export interface LaneLine {
  lane: number;
  from: number;
  to: number;
  /** Where across the lane it may run, from the lane's centre, px. */
  range: { min: number; max: number };
  /** Where it runs. */
  offset: number;
}

/** A part of an edge that runs down a gutter, along the gaps it passes. */
export interface GutterLine extends TrackLine {
  gutter: number;
}

/**
 * An edge with an end on the grid: the line that leaves its source and the one
 * that enters its target, which are one line when it runs straight down, and
 * the line down a gutter between them.
 */
export interface Link {
  id: string;
  source: Cell | undefined;
  target: Cell | undefined;
  leave: LaneLine | undefined;
  enter: LaneLine | undefined;
  gutter: GutterLine | undefined;
  label: Size | undefined;
}

/** Which way each edge with an end on the grid runs, but for those from a node to itself. */
export function linksOf(
  board: Board,
  cells: ReadonlyMap<string, Cell>,
  rows: number,
  sizes: BoardSizes,
): Link[] {
  const occupied = new Set([...cells.values()].map(({ lane, step }) => `${lane}/${step}`));
  /** Whether `lane` has no node on the rows from `first` up to `end`. */
  const empty = (lane: number, first: number, end: number) => {
    for (let row = first; row < end; row += 1) {
      if (occupied.has(`${lane}/${row}`)) {
        return false;
      }
    }
    return true;
  };
  // The lanes of one grid are all in the same group, or all in none.
  const inGroup = board.lanes.some(({ group }) => group !== null);
  return board.edges.flatMap((edge): Link[] => {
    const source = cells.get(edge.from);
    const target = cells.get(edge.to);
    if (source !== undefined && source === target) {
      return [];
    }
    const lines =
      source === undefined
        ? target && linesIn(target, board.lanes.length, inGroup)
        : target === undefined
          ? linesOut(source, rows, board.lanes.length, empty)
          : linesBetween(source, target, empty);
    return lines === undefined
      ? []
      : [{ id: edge.id, source, target, label: sizes.edgeLabels.get(edge.id), ...lines }];
  });
}

type Lines = Pick<Link, 'leave' | 'enter' | 'gutter'>;
type IsEmpty = (lane: number, first: number, end: number) => boolean;

function linesBetween(source: Cell, target: Cell, empty: IsEmpty): Lines {
  const below = source.step + 1;
  const above = target.step;
  if (below <= above) {
    if (empty(source.lane, below, above)) {
      const leave = laneLine(source.lane, below, above);
      return source.lane === target.lane
        ? { leave, enter: leave, gutter: undefined }
        : { leave, enter: laneLine(target.lane, above, above), gutter: undefined };
    }
    if (empty(target.lane, below, above)) {
      return {
        leave: laneLine(source.lane, below, below),
        enter: laneLine(target.lane, below, above),
        gutter: undefined,
      };
    }
  }
  const gutter = target.lane > source.lane ? source.lane + 1 : source.lane;
  return {
    leave: laneLine(source.lane, below, below),
    enter: laneLine(target.lane, above, above),
    gutter: gutterLine(gutter, [
      { at: below, lane: source.lane },
      { at: above, lane: target.lane },
    ]),
  };
}

/** The lines of an edge from the bottom of `source` out of the grid. */
function linesOut(source: Cell, rows: number, lanes: number, empty: IsEmpty): Lines {
  const below = source.step + 1;
  if (empty(source.lane, below, rows)) {
    return { leave: laneLine(source.lane, below, rows), enter: undefined, gutter: undefined };
  }
  return {
    leave: laneLine(source.lane, below, below),
    enter: undefined,
    gutter: gutterLine(outwardGutter(source.lane, lanes), [
      { at: below, lane: source.lane },
      { at: rows },
    ]),
  };
}

/**
 * The lines of an edge from outside the grid to the top of `target`. It comes
 * in down a gutter even to the first row, clear of the lanes' names. The name of
 * a group stands above the left border of its first lane, so an edge into that
 * lane comes in at the lane's right.
 */
function linesIn(target: Cell, lanes: number, inGroup: boolean): Lines {
  const gutter = inGroup && target.lane === 0 ? 1 : outwardGutter(target.lane, lanes);
  return {
    leave: undefined,
    enter: laneLine(target.lane, target.step, target.step),
    gutter: gutterLine(gutter, [
      { at: -1 },
      { at: target.step, lane: target.lane },
    ]),
  };
}

/** The gutter beside `lane` on the side nearer the grid's border. */
function outwardGutter(lane: number, lanes: number): number {
  return lane < lanes / 2 ? lane : lane + 1;
}

/** A line down `lane` whose place across it is not known yet. */
function laneLine(lane: number, from: number, to: number): LaneLine {
  return { lane, from, to, range: { min: -Infinity, max: Infinity }, offset: 0 };
}

/** A line down `gutter` between two gaps, turning off to a lane where it has one. */
function gutterLine(
  gutter: number,
  ends: readonly [{ at: number; lane?: number }, { at: number; lane?: number }],
): GutterLine {
  return {
    gutter,
    lo: Math.min(ends[0].at, ends[1].at),
    hi: Math.max(ends[0].at, ends[1].at),
    turns: ends.flatMap(({ at, lane }) =>
      lane === undefined ? [] : [{ at, towards: lane < gutter ? 'first' : 'last' } as const],
    ),
  };
}

/**
 * Give every line down a lane its place across it. The ends that share a side
 * of a node spread about its middle, in the order of where their edges lead,
 * and each line then moves as little as it must to keep clear of the others
 * that pass the same gap of the lane.
 */
export function spreadEnds(links: Link[]): void {
  interface End {
    link: Link;
    line: LaneLine;
    /** Where the edge leads, from left to right: by lane, then by place in it. */
    towards: number;
  }
  const sides = new Map<string, { cell: Cell; ends: End[] }>();
  const addEnd = (link: Link, side: 'top' | 'bottom', cell: Cell, line: LaneLine) => {
    const other = side === 'bottom' ? link.target : link.source;
    const at = link.gutter
      ? { lane: link.gutter.gutter - 0.5, offset: 0 }
      : (other ?? cell);
    const key = `${side}/${cell.id}`;
    const found = sides.get(key) ?? { cell, ends: [] };
    found.ends.push({ link, line, towards: at.lane * 1e6 + at.offset });
    sides.set(key, found);
  };
  for (const link of links) {
    const { source, target } = link;
    if (link.leave !== undefined && link.leave === link.enter && source && target) {
      const range = overlap(sideRange(source), sideRange(target));
      if (range === null) {
        // No line straight down meets both nodes: the edge runs across just
        // above its target.
        link.enter = laneLine(target.lane, target.step, target.step);
      } else {
        link.leave.range = range;
      }
    }
    if (source !== undefined && link.leave !== undefined) {
      addEnd(link, 'bottom', source, link.leave);
    }
    if (target !== undefined && link.enter !== undefined) {
      addEnd(link, 'top', target, link.enter);
    }
  }

  const wanted = new Map<LaneLine, { offset: number; among: number }>();
  for (const { cell, ends } of sides.values()) {
    const range = sideRange(cell);
    const spacing = Math.min(END_SPREAD, (range.max - range.min) / Math.max(1, ends.length - 1));
    ends.sort((a, b) => a.towards - b.towards);
    ends.forEach(({ link, line }, index) => {
      if (link.leave !== link.enter) {
        line.range = range;
      }
      // A line straight down takes its place on the side with more ends.
      if ((wanted.get(line)?.among ?? 0) < ends.length) {
        const offset = cell.offset + (index - (ends.length - 1) / 2) * spacing;
        wanted.set(line, { offset, among: ends.length });
      }
    });
  }

  const straight = (link: Link) => link.leave === link.enter;
  const placed = new Set<LaneLine>();
  for (const link of [...links.filter(straight), ...links.filter((link) => !straight(link))]) {
    for (const line of [link.leave, link.enter]) {
      if (line === undefined || placed.has(line)) {
        continue;
      }
      const beside = [...placed].filter(
        (other) => other.lane === line.lane && other.from <= line.to && line.from <= other.to,
      );
      line.offset = freePlace(
        wanted.get(line)?.offset ?? 0,
        line.range,
        beside.map((other) => other.offset),
      );
      placed.add(line);
    }
  }
}

/** Where along its side an edge may end on `cell`, from its lane's centre. */
function sideRange(cell: Cell): { min: number; max: number } {
  const reach = cell.width / 2 - Math.min(SIDE_MARGIN, cell.width / 4);
  return { min: cell.offset - reach, max: cell.offset + reach };
}

function overlap(
  a: { min: number; max: number },
  b: { min: number; max: number },
): { min: number; max: number } | null {
  const min = Math.max(a.min, b.min);
  const max = Math.min(a.max, b.max);
  return min <= max ? { min, max } : null;
}
