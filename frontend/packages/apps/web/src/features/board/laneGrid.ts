import type { Board } from '@delta/wire-gen';
import type { Point, Rect, Size } from './geometry';
import { stepsOf } from './laneSteps';
import { LABEL_CLEARANCE as LOOP_LABEL_CLEARANCE } from './edgeLabels';
import { assignTracks, freePlace, type TrackLine } from './laneTracks';

/**
 * The grid the nodes in lanes stand on: lanes are its columns, steps its rows
 * (see `stepsOf`), and edges run orthogonally between them.
 *
 * An edge leaves a node at its bottom and enters one at its top. It runs
 * across in the gaps between rows, and down in the gutters between lanes, or
 * straight down a lane where the lane has no node on the rows it passes. So no
 * edge meets a node but its own ends. Lines that could run along one another
 * are given places apart: those down a lane by `freePlace`, those in a gap or
 * a gutter by `assignTracks`.
 *
 * An edge from a node to itself is apart from all of these: it is a small loop at
 * the node's left, no higher than the node, with its label beyond it (see
 * `loopsOf`). Its lane is widened to hold both.
 *
 * An edge with only one end in a lane is routed to the grid's border, at the
 * top when it comes in and at the bottom when it goes out.
 *
 * Gap `g` is the one above row `g`; the last is below every row. Gutter `i` is
 * the one left of lane `i`; the last is right of every lane.
 */

/** The sizes a board's parts render at, each by its id. */
export interface BoardSizes {
  nodes: ReadonlyMap<string, Size>;
  /** The label of each edge that has one. */
  edgeLabels: ReadonlyMap<string, Size>;
  /** Each lane's name, which its column is at least as wide as. */
  laneNames: ReadonlyMap<string, Size>;
  /** Each group's name, which its frame is at least as wide as. */
  groupNames: ReadonlyMap<string, Size>;
}

/** The grid laid out, its top left corner at 0, 0. */
export interface LaneGrid extends Size {
  nodes: Map<string, Rect>;
  /** The step each of those nodes stands on. */
  steps: Map<string, number>;
  /** Each edge's route, or the part inside the grid of one that crosses its border. */
  edges: Map<string, Point[]>;
  /** The edges that cross the border: at which side, and how far along it. */
  crossings: Map<string, { side: 'top' | 'bottom'; x: number }>;
  /** Each lane's band. */
  lanes: Map<string, Rect>;
}

/** The height of the strip at a lane's top that holds its name, px. */
export const LANE_HEADER = 36;
/** The least space between two nodes of a lane on one step, px. */
const NODE_GAP = 32;
/** The least height of a gap between two rows, px. */
const ROW_GAP = 48;
/** The space between the names, or the bottom of the lanes, and the nodes, px. */
const END_GAP = 12;
/** The height a grid with no node has under the names, px. */
const EMPTY_HEIGHT = 40;
/**
 * The space between two bands, px. The drawing's background shows in it, which
 * tells the lanes apart when the drawing is zoomed out and a line would not.
 */
export const LANE_GAP = 10;
/** The least width of the bands in a gutter between two lanes, px; half of it at either end. */
const GUTTER = 40;
/** The space between a gutter's lines and the lanes beside it, px. */
const GUTTER_PAD = 20;
/** The space between two tracks, px. */
const TRACK = 12;
/** The space between a row of nodes and the first line across beside it, px. */
const STUB = 20;
/** The space between the ends of two edges on one side of a node, px. */
const END_SPREAD = 14;
/** How close to the end of a node's side an edge may end, px. */
const SIDE_MARGIN = 8;
/** How far an edge from a node to itself runs from the node, or from the label within it, px. */
const LOOP_OUT = 10;
/** The space kept between an edge's label and a node, px. */
const LABEL_CLEARANCE = 8;
/** The space kept around an edge's label on a line across, above and below, px. */
const LABEL_MARGIN = 2;

/** A node on the grid. */
interface Cell extends Size {
  id: string;
  lane: number;
  step: number;
  /** Its centre, from the centre of its lane, px. */
  offset: number;
  /** The edges from it to itself, the innermost first. */
  loops: Loop[];
}

/** An edge from a node to itself. */
interface Loop {
  id: string;
  /** How far left of the node it runs, px. */
  out: number;
  /** How far left of the node it and its label reach, px. */
  reach: number;
}

/** How a lane's nodes lie about its centre: the room they take on either side of it, px. */
interface Column {
  left: number;
  right: number;
}

/** A part of an edge that runs down a lane, over the gaps `from` to `to`. */
interface LaneLine {
  lane: number;
  from: number;
  to: number;
  /** Where across the lane it may run, from the lane's centre, px. */
  range: { min: number; max: number };
  /** Where it runs. */
  offset: number;
}

/** A part of an edge that runs down a gutter, along the gaps it passes. */
interface GutterLine extends TrackLine {
  gutter: number;
}

/** A part of an edge that runs across a gap. */
interface GapLine extends TrackLine {
  gap: number;
  start: number;
  end: number;
  label: Size | undefined;
}

/**
 * An edge with an end on the grid: the line that leaves its source and the one
 * that enters its target, which are one line when it runs straight down, and
 * the line down a gutter between them.
 */
interface Link {
  id: string;
  source: Cell | undefined;
  target: Cell | undefined;
  leave: LaneLine | undefined;
  enter: LaneLine | undefined;
  gutter: GutterLine | undefined;
  label: Size | undefined;
}

/** Lay out the nodes of `board` that are in a lane, and their edges. */
export function layoutGrid(board: Board, sizes: BoardSizes): LaneGrid {
  const cells = cellsOf(board, sizes);
  const rows = Math.max(-1, ...[...cells.values()].map((cell) => cell.step)) + 1;
  const links = linksOf(board, cells, rows, sizes);
  const columns = placeInRows(board, cells, links, sizes);
  spreadEnds(links);

  const x = placeColumns(columns, links);
  const { lines, linesOf } = gapLines(links, x);
  const y = placeRows(cells, rows, lines, links);

  const nodes = new Map(
    [...cells.values()].map((cell) => [
      cell.id,
      {
        x: x.ofCell(cell) - cell.width / 2,
        y: y.rowTop[cell.step] + (y.rowHeight[cell.step] - cell.height) / 2,
        width: cell.width,
        height: cell.height,
      },
    ]),
  );
  const edges = new Map<string, Point[]>();
  const crossings: LaneGrid['crossings'] = new Map();
  for (const link of links) {
    const { id, source, target } = link;
    const from = source && nodes.get(source.id);
    const to = target && nodes.get(target.id);
    const start = link.leave ? x.ofLine(link.leave) : x.ofGutter(link.gutter);
    const end = link.enter ? x.ofLine(link.enter) : x.ofEnd(link);
    edges.set(
      id,
      tidy([
        { x: start, y: from ? from.y + from.height : 0 },
        ...(linesOf.get(link) ?? []).flatMap((line) => [
          { x: line.start, y: y.ofLine(line) },
          { x: line.end, y: y.ofLine(line) },
        ]),
        { x: end, y: to ? to.y : y.height },
      ]),
    );
    if (source === undefined) {
      crossings.set(id, { side: 'top', x: start });
    } else if (target === undefined) {
      crossings.set(id, { side: 'bottom', x: end });
    }
  }
  for (const { id, loops } of cells.values()) {
    const rect = nodes.get(id) as Rect;
    loops.forEach((loop, index) => edges.set(loop.id, loopRoute(rect, loop, index, loops.length)));
  }
  const lanes = new Map(
    board.lanes.map((lane, index) => [
      lane.id,
      {
        x: x.bands[index].left,
        y: 0,
        width: x.bands[index].right - x.bands[index].left,
        height: y.height,
      },
    ]),
  );
  const steps = new Map([...cells.values()].map(({ id, step }) => [id, step]));
  return { nodes, steps, edges, crossings, lanes, width: x.width, height: y.height };
}

/** The nodes of `board` that are in a lane, by id, each at its lane's centre. */
function cellsOf(board: Board, sizes: BoardSizes): Map<string, Cell> {
  const laneIndex = new Map(board.lanes.map((lane, index) => [lane.id, index]));
  const laneOf = new Map(
    board.nodes.flatMap((node) => {
      const lane = node.lane === null ? undefined : laneIndex.get(node.lane);
      return lane === undefined ? [] : [[node.id, lane] as const];
    }),
  );
  const steps = stepsOf(board, laneOf);
  return new Map(
    [...laneOf].map(([id, lane]) => {
      const { width, height } = sizes.nodes.get(id) ?? { width: 0, height: 0 };
      const loops = loopsOf(board, id, sizes);
      return [id, { id, lane, step: steps.get(id) ?? 0, width, height, offset: 0, loops }];
    }),
  );
}

/** The edges from the node `id` to itself, each running round those before it and their labels. */
function loopsOf(board: Board, id: string, sizes: BoardSizes): Loop[] {
  let reach = 0;
  return board.edges
    .filter(({ from, to }) => from === id && to === id)
    .map((edge) => {
      const out = reach + LOOP_OUT;
      const label = sizes.edgeLabels.get(edge.id);
      reach = label === undefined ? out : out + LOOP_LABEL_CLEARANCE + label.width;
      return { id: edge.id, out, reach };
    });
}

/**
 * The route of the loop at `index` of the `count` on the node at `rect`. It
 * leaves low on the node's left side and comes back in above, against the way
 * the board runs, so that it reads as going back.
 */
function loopRoute(rect: Rect, { out }: Loop, index: number, count: number): Point[] {
  const apart = rect.height / (2 * count + 1);
  const above = rect.y + apart * (count - index);
  const below = rect.y + rect.height - apart * (count - index);
  return [
    { x: rect.x, y: below },
    { x: rect.x - out, y: below },
    { x: rect.x - out, y: above },
    { x: rect.x, y: above },
  ];
}

/** Which way each edge with an end on the grid runs, but for those from a node to itself. */
function linksOf(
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

/** The room a label needs on either side of a line down, clear of the nodes. */
function labelRoom(label: Size | undefined): number {
  return label === undefined ? 0 : label.width / 2 + LABEL_CLEARANCE;
}

/**
 * Stand the nodes of each lane on each step side by side about the lane's
 * centre, in the board's order, with room between them for the labels of their
 * edges and for their loops. Returns the room each lane needs, for its nodes and
 * its name. Loops do not move the nodes off the centre, so that edges still run
 * straight down the lane.
 */
function placeInRows(
  board: Board,
  cells: ReadonlyMap<string, Cell>,
  links: readonly Link[],
  sizes: BoardSizes,
): Column[] {
  const room = new Map<string, number>();
  for (const { source, target, label } of links) {
    for (const cell of [source, target]) {
      if (cell !== undefined) {
        room.set(cell.id, Math.max(room.get(cell.id) ?? 0, labelRoom(label)));
      }
    }
  }
  const places = new Map<string, Cell[]>();
  for (const cell of cells.values()) {
    const key = `${cell.lane}/${cell.step}`;
    places.set(key, [...(places.get(key) ?? []), cell]);
  }
  const columns = board.lanes.map((lane): Column => {
    const half = (sizes.laneNames.get(lane.id)?.width ?? 0) / 2;
    return { left: half, right: half };
  });
  for (const beside of places.values()) {
    let width = 0;
    beside.forEach((cell, index) => {
      if (index > 0) {
        width +=
          loopReach(cell) +
          Math.max(NODE_GAP, room.get(cell.id) ?? 0, room.get(beside[index - 1].id) ?? 0);
      }
      cell.offset = width + cell.width / 2;
      width += cell.width;
    });
    for (const cell of beside) {
      cell.offset -= width / 2;
    }
    const column = columns[beside[0].lane];
    column.left = Math.max(column.left, width / 2 + loopReach(beside[0]));
    column.right = Math.max(column.right, width / 2);
  }
  return columns;
}

/** How far left of `cell` its loops and their labels reach, px. */
function loopReach({ loops }: Cell): number {
  return loops.at(-1)?.reach ?? 0;
}

/**
 * Give every line down a lane its place across it. The ends that share a side
 * of a node spread about its middle, in the order of where their edges lead,
 * and each line then moves as little as it must to keep clear of the others
 * that pass the same gap of the lane.
 */
function spreadEnds(links: Link[]): void {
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

/** Where everything lies across the grid. */
interface Across {
  width: number;
  /** The two sides of each lane's band. */
  bands: { left: number; right: number }[];
  ofCell: (cell: Cell) => number;
  ofLine: (line: LaneLine) => number;
  ofGutter: (line: GutterLine | undefined) => number;
  /** Where an edge that leaves the grid crosses its border. */
  ofEnd: (link: Link) => number;
}

/**
 * Set the lanes side by side, each gutter wide enough for the lines in it and
 * for a label on any of them, or on a line down a lane beside it. The bands of
 * two lanes end in the gutter between them, `LANE_GAP` apart.
 */
function placeColumns(columns: readonly Column[], links: readonly Link[]): Across {
  const lanes = columns.length;
  const gutters = Array.from({ length: lanes + 1 }, (_, index) => ({
    lines: [] as GutterLine[],
    pad: GUTTER_PAD,
    gap: index === 0 || index === lanes ? 0 : LANE_GAP,
    least: index === 0 || index === lanes ? GUTTER / 2 : GUTTER + LANE_GAP,
  }));
  for (const { leave, enter, gutter, label } of links) {
    const room = labelRoom(label);
    if (gutter !== undefined) {
      const at = gutters[gutter.gutter];
      at.lines.push(gutter);
      at.pad = Math.max(at.pad, room);
    }
    for (const line of [leave, enter]) {
      if (line !== undefined) {
        for (const at of [gutters[line.lane], gutters[line.lane + 1]]) {
          at.least = Math.max(at.least, room);
        }
      }
    }
  }

  const lineX = new Map<GutterLine, number>();
  const columnLeft: number[] = [];
  const bands: Across['bands'] = [];
  let x = 0;
  gutters.forEach(({ lines, pad, gap, least }, index) => {
    // Positions along a gutter are gap numbers, not px: with this clearance,
    // two lines that end in the same gap do not share a track.
    const tracks = assignTracks(lines, 0.5);
    const count = Math.max(0, ...[...tracks.values()].map((track) => track + 1));
    // An even number of places, half of them on either side of the gap between
    // two bands, so that no line runs down in the gap.
    const places = count + (count % 2);
    const spread = count === 0 ? 0 : TRACK * (places - 1) + gap;
    const width = Math.max(least, count === 0 ? 0 : 2 * pad + spread);
    const first = x + (width - spread) / 2;
    for (const [line, track] of tracks) {
      lineX.set(line, first + track * TRACK + (track < places / 2 ? 0 : gap));
    }
    if (index > 0) {
      bands[index - 1].right = index === lanes ? x + width : x + (width - gap) / 2;
    }
    if (index < lanes) {
      const left = index === 0 ? 0 : x + (width + gap) / 2;
      bands.push({ left, right: left });
    }
    x += width;
    if (index < lanes) {
      columnLeft.push(x);
      x += columns[index].left + columns[index].right;
    }
  });

  const centre = (lane: number) => columnLeft[lane] + columns[lane].left;
  const ofLine = (line: LaneLine) => centre(line.lane) + line.offset;
  const ofGutter = (line: GutterLine | undefined) =>
    line === undefined ? 0 : (lineX.get(line) ?? 0);
  return {
    width: x,
    bands,
    ofCell: (cell) => centre(cell.lane) + cell.offset,
    ofLine,
    ofGutter,
    ofEnd: ({ leave, gutter }) =>
      gutter === undefined && leave !== undefined ? ofLine(leave) : ofGutter(gutter),
  };
}

/** The lines across the gaps that join up the lines down of each edge. */
function gapLines(
  links: readonly Link[],
  x: Across,
): { lines: GapLine[]; linesOf: Map<Link, GapLine[]> } {
  const linesOf = new Map<Link, GapLine[]>();
  for (const link of links) {
    const { leave, enter, gutter, label } = link;
    const own: GapLine[] = [];
    const add = (gap: number, start: number, end: number, turns: TrackLine['turns']) => {
      own.push({
        gap,
        start,
        end,
        lo: Math.min(start, end),
        hi: Math.max(start, end),
        turns,
        label,
      });
    };
    if (gutter !== undefined) {
      const middle = x.ofGutter(gutter);
      if (leave !== undefined) {
        const start = x.ofLine(leave);
        add(leave.to, start, middle, [
          { at: start, towards: 'first' },
          { at: middle, towards: gutter.hi > leave.to ? 'last' : 'first' },
        ]);
      }
      if (enter !== undefined) {
        const end = x.ofLine(enter);
        add(enter.from, middle, end, [
          { at: middle, towards: gutter.hi > enter.from ? 'last' : 'first' },
          { at: end, towards: 'last' },
        ]);
      }
    } else if (leave !== undefined && enter !== undefined && leave !== enter) {
      const [start, end] = [x.ofLine(leave), x.ofLine(enter)];
      if (Math.abs(start - end) > 1e-6) {
        add(leave.to, start, end, [
          { at: start, towards: 'first' },
          { at: end, towards: 'last' },
        ]);
      }
    }
    linesOf.set(link, own);
  }
  return { lines: [...linesOf.values()].flat(), linesOf };
}

/** Where everything lies down the grid. */
interface Down {
  height: number;
  rowTop: number[];
  rowHeight: number[];
  ofLine: (line: GapLine) => number;
}

/**
 * Set the rows one below another, each gap high enough for the lines across
 * it, and for a label on one of them or on the piece of a line down beside it.
 */
function placeRows(
  cells: ReadonlyMap<string, Cell>,
  rows: number,
  lines: readonly GapLine[],
  links: readonly Link[],
): Down {
  const rowHeight = Array.from({ length: rows }, () => 0);
  for (const { step, height } of cells.values()) {
    rowHeight[step] = Math.max(rowHeight[step], height);
  }
  if (rows === 0) {
    return { height: LANE_HEADER + EMPTY_HEIGHT, rowTop: [], rowHeight, ofLine: () => 0 };
  }
  const labelHeight = Math.max(0, ...links.map(({ label }) => label?.height ?? 0));
  const stub = Math.max(STUB, labelHeight + 2 * LABEL_MARGIN);
  const lineY = new Map<GapLine, number>();
  const rowTop: number[] = [];
  let y = LANE_HEADER;
  for (let gap = 0; gap <= rows; gap += 1) {
    const tracks = assignTracks(
      lines.filter((line) => line.gap === gap),
      LABEL_CLEARANCE,
    );
    // How far the lines beside each track must keep from it.
    const reach: number[] = [];
    for (const [line, track] of tracks) {
      const needed = line.label === undefined ? 0 : line.label.height / 2 + LABEL_MARGIN;
      reach[track] = Math.max(reach[track] ?? TRACK / 2, needed);
    }
    const across: number[] = [];
    reach.forEach((needed, track) => {
      across.push(track === 0 ? 0 : across[track - 1] + reach[track - 1] + needed);
    });
    const spread = across.at(-1) ?? 0;
    const least = gap === 0 || gap === rows ? END_GAP : Math.max(ROW_GAP, stub);
    const height = Math.max(least, reach.length === 0 ? 0 : 2 * stub + spread);
    for (const [line, track] of tracks) {
      lineY.set(line, y + (height - spread) / 2 + across[track]);
    }
    y += height;
    if (gap < rows) {
      rowTop.push(y);
      y += rowHeight[gap];
    }
  }
  return { height: y, rowTop, rowHeight, ofLine: (line) => lineY.get(line) ?? 0 };
}

/** `points` without those repeated or in the middle of a straight run. */
export function tidy(points: readonly Point[]): Point[] {
  const kept: Point[] = [];
  for (const point of points) {
    const last = kept.at(-1);
    if (last !== undefined && last.x === point.x && last.y === point.y) {
      continue;
    }
    const before = kept.at(-2);
    if (
      last !== undefined &&
      before !== undefined &&
      ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))
    ) {
      kept.pop();
    }
    kept.push(point);
  }
  return kept;
}
