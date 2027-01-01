import type { Board } from '@delta/wire-gen';
import { LABEL_BADGE_ROOM } from './edgeLabels';
import type { Size } from './geometry';
import { stepsOf } from './laneSteps';
import { loopsOf, reachOf, type Loop, type LoopSide } from './loops';

/**
 * The nodes of a lane grid (see `laneGrid.ts`): the lane and step each stands
 * on, and where it stands about its lane's centre among the nodes beside it.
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

/** The least space between two nodes of a lane on one step, px. */
const NODE_GAP = 32;
/** The space kept between an edge's label and a node, px. */
export const LANE_LABEL_CLEARANCE = 8;

/** A node on the grid. */
export interface Cell extends Size {
  id: string;
  lane: number;
  step: number;
  /** Its centre, from the centre of its lane, px. */
  offset: number;
  /** The edges from it to itself, the innermost first. */
  loops: Loop[];
  /** The side of it they are on. */
  loopSide: LoopSide;
}

/** How a lane's nodes lie about its centre: the room they take on either side of it, px. */
export interface Column {
  left: number;
  right: number;
}

/** What `placeInRows` reads of an edge with an end on the grid. */
interface Ends {
  source: Cell | undefined;
  target: Cell | undefined;
  label: Size | undefined;
}

/** The nodes of `board` that are in a lane, by id, each at its lane's centre. */
export function cellsOf(board: Board, sizes: BoardSizes): Map<string, Cell> {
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
      const loops = loopsOf(
        board.edges
          .filter(({ from, to }) => from === id && to === id)
          .map((edge) => ({ id: edge.id, label: sizes.edgeLabels.get(edge.id) })),
      );
      const loopSide = loopSideOf(board, id, laneOf);
      const step = steps.get(id) ?? 0;
      return [id, { id, lane, step, width, height, offset: 0, loops, loopSide }];
    }),
  );
}

/**
 * The side of the node `id` its loops go on: the right, where the eye goes on
 * to after the node, unless more of its other edges lead to lanes on the right
 * than to lanes on the left.
 */
function loopSideOf(board: Board, id: string, laneOf: ReadonlyMap<string, number>): LoopSide {
  const lane = laneOf.get(id) ?? 0;
  let rightward = 0;
  for (const { from, to } of board.edges) {
    if (from === id || to === id) {
      rightward += Math.sign((laneOf.get(from === id ? to : from) ?? lane) - lane);
    }
  }
  return rightward > 0 ? 'left' : 'right';
}

/**
 * The room a label needs on either side of a line down, clear of the nodes:
 * half its width, and `LABEL_BADGE_ROOM` for the comment badge that reaches out
 * past a label's side, whether it has comments or not. The room between two
 * lines is that of one of their labels, so it holds the whole of the badge's.
 */
export function labelRoom(label: Size | undefined): number {
  return label === undefined ? 0 : label.width / 2 + LABEL_BADGE_ROOM + LANE_LABEL_CLEARANCE;
}

/**
 * Stand the nodes of each lane on each step side by side about the lane's
 * centre, in the board's order, with room between them for the labels of their
 * edges and for their loops. Returns the room each lane needs, for its nodes and
 * its name. Loops do not move the nodes off the centre, so that edges still run
 * straight down the lane.
 */
export function placeInRows(
  board: Board,
  cells: ReadonlyMap<string, Cell>,
  links: readonly Ends[],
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
          reachBeside(beside[index - 1], 'right') +
          reachBeside(cell, 'left') +
          Math.max(NODE_GAP, room.get(cell.id) ?? 0, room.get(beside[index - 1].id) ?? 0);
      }
      cell.offset = width + cell.width / 2;
      width += cell.width;
    });
    for (const cell of beside) {
      cell.offset -= width / 2;
    }
    const column = columns[beside[0].lane];
    column.left = Math.max(column.left, width / 2 + reachBeside(beside[0], 'left'));
    const last = beside[beside.length - 1];
    column.right = Math.max(column.right, width / 2 + reachBeside(last, 'right'));
  }
  return columns;
}

/** How far beyond `side` of `cell` its loops and their labels reach, px. */
function reachBeside({ loops, loopSide }: Cell, side: LoopSide): number {
  return side === loopSide ? reachOf(loops) : 0;
}
