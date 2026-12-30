import type { Size } from './geometry';
import { LANE_LABEL_CLEARANCE, type Cell } from './laneCells';
import { TRACK, type Across } from './laneColumns';
import type { Link } from './laneLinks';
import { assignTracks, type TrackLine } from './laneTracks';

/**
 * Where everything of a lane grid lies down it (see `laneGrid.ts`): the lines
 * across the gaps between rows that join up each edge's lines down, the track
 * each of them runs in, and the rows one below another.
 */

/** The height of the strip at a lane's top that holds its name, px. */
export const LANE_HEADER = 36;
/** The least height of a gap between two rows, px. */
const ROW_GAP = 48;
/** The space between the names, or the bottom of the lanes, and the nodes, px. */
const END_GAP = 12;
/** The height a grid with no node has under the names, px. */
const EMPTY_HEIGHT = 40;
/** The space between a row of nodes and the first line across beside it, px. */
const STUB = 20;
/** The space kept around an edge's label on a line across, above and below, px. */
const LABEL_MARGIN = 2;

/** A part of an edge that runs across a gap. */
export interface GapLine extends TrackLine {
  gap: number;
  start: number;
  end: number;
  label: Size | undefined;
}

/** The lines across the gaps that join up the lines down of each edge. */
export function gapLines(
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
export interface Down {
  height: number;
  rowTop: number[];
  rowHeight: number[];
  ofLine: (line: GapLine) => number;
}

/**
 * Set the rows one below another, each gap high enough for the lines across
 * it, and for a label on one of them or on the piece of a line down beside it.
 * Where several labels crowd one gap, `laneRoom.ts` makes it higher after.
 */
export function placeRows(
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
      LANE_LABEL_CLEARANCE,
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
