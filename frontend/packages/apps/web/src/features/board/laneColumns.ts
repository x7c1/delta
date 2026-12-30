import { labelRoom, type Cell, type Column } from './laneCells';
import type { GutterLine, LaneLine, Link } from './laneLinks';
import { assignTracks } from './laneTracks';

/**
 * Where everything of a lane grid lies across it (see `laneGrid.ts`): the
 * lanes side by side with the gutters between them, and the track each line
 * down a gutter runs in.
 */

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
export const TRACK = 12;

/** Where everything lies across the grid. */
export interface Across {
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
export function placeColumns(columns: readonly Column[], links: readonly Link[]): Across {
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
