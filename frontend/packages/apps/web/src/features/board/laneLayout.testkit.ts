import type { Board, BoardEdge, BoardLane, BoardNode } from '@delta/wire-gen';
import { placeLabels } from './edgeLabels';
import type { BoardLayout, BoardSizes, Point, Rect } from './layout';
import { LANE_GAP } from './laneGrid';
import { laneSiblings } from './laneSiblings';
import { segmentsOf, type Piece } from './pieces';

/** Boards with lanes to lay out, and what must hold of every layout of one. */

/**
 * A board of `lanes`, each named by its id; `nodes` as `lane/id`, or `id` for
 * one in no lane; and `edges` as `from>to` or `from>to:label`.
 */
export function lanedBoard(lanes: string[], nodes: string[], edges: string[]): Board {
  return {
    id: 'b-lanes',
    title: 'Lanes',
    groups: [],
    lanes: lanes.map((id): BoardLane => ({ id, label: id, group: null })),
    nodes: nodes.map((spec): BoardNode => {
      const [id, lane = null] = spec.split('/').reverse();
      return { id, label: id, note: null, lane, group: null };
    }),
    edges: edges.map((spec, index): BoardEdge => {
      const [ends, label = null] = spec.split(':');
      const [from, to] = ends.split('>');
      return { id: `e-${index}`, from, to, label };
    }),
  };
}

/** Sizes for `board`: nodes of varied widths and heights, 8 px to a letter of text. */
export function lanedSizes(board: Board): BoardSizes {
  const text = (value: string) => ({ width: value.length * 8, height: 20 });
  return {
    nodes: new Map(
      board.nodes.map((node, index) => [
        node.id,
        { width: 70 + (index % 4) * 30, height: index % 5 === 3 ? 80 : 40 },
      ]),
    ),
    edgeLabels: new Map(
      board.edges.flatMap((edge) => (edge.label === null ? [] : [[edge.id, text(edge.label)]])),
    ),
    laneNames: new Map(board.lanes.map((lane) => [lane.id, text(lane.label)])),
    groupNames: new Map(board.groups.map((group) => [group.id, text(group.label)])),
  };
}

/** Whether two boxes overlap; boxes that only touch do not. */
export function boxesOverlap(a: Rect, b: Rect): boolean {
  const slack = 0.01;
  return (
    a.x + slack < b.x + b.width &&
    b.x + slack < a.x + a.width &&
    a.y + slack < b.y + b.height &&
    b.y + slack < a.y + a.height
  );
}

/** The box a straight piece of a route covers: no width, or no height, across it. */
function boxOf({ from, to }: Piece): Rect {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(from.x - to.x),
    height: Math.abs(from.y - to.y),
  };
}

function crosses(piece: Piece, rect: Rect): boolean {
  const line = boxOf(piece);
  return (
    line.x + line.width > rect.x + 0.01 &&
    line.x < rect.x + rect.width - 0.01 &&
    line.y + line.height > rect.y + 0.01 &&
    line.y < rect.y + rect.height - 0.01
  );
}

/** How far two pieces run along one another, less than a pixel apart; 0 when they do not. */
function runTogether(a: Piece, b: Piece): number {
  const [one, other] = [boxOf(a), boxOf(b)];
  const along = (start: number, length: number, start2: number, length2: number) =>
    Math.min(start + length, start2 + length2) - Math.max(start, start2);
  if (one.width === 0 && other.width === 0 && Math.abs(one.x - other.x) < 1) {
    return Math.max(0, along(one.y, one.height, other.y, other.height));
  }
  if (one.height === 0 && other.height === 0 && Math.abs(one.y - other.y) < 1) {
    return Math.max(0, along(one.x, one.width, other.x, other.width));
  }
  return 0;
}

/** Whether `inner` lies within `outer`. */
export function isWithin(inner: Rect, outer: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y >= outer.y &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/**
 * What is wrong with a layout of a board with lanes, in words; nothing when
 * all of it is right: every node lies in its lane's band and at its size, the
 * bands of the lanes in one group, or in none, are in order and `LANE_GAP`
 * apart with no route running down between them, every route is orthogonal, joins its ends, runs through no other node
 * and along no other route, and no label covers a node.
 */
export function faults(board: Board, sizes: BoardSizes, placed: BoardLayout): string[] {
  const found: string[] = [];
  const nodes = [...placed.nodes];
  const laneOf = new Map(board.nodes.map((node) => [node.id, node.lane]));
  const rectOf = (id: string) => placed.nodes.get(id) as Rect;
  for (const node of board.nodes) {
    const rect = rectOf(node.id);
    const size = sizes.nodes.get(node.id);
    if (rect.width !== size?.width || rect.height !== size.height) {
      found.push(`${node.id} is not at its size`);
    }
    for (const [id, lane] of placed.lanes) {
      if (id === node.lane ? !isWithin(rect, lane) : boxesOverlap(rect, lane)) {
        found.push(`${node.id} is ${id === node.lane ? 'not within' : 'on'} lane ${id}`);
      }
    }
  }
  nodes.forEach(([id, rect], index) => {
    for (const [other, beside] of nodes.slice(index + 1)) {
      if (boxesOverlap(rect, beside)) {
        found.push(`${id} covers ${other}`);
      }
    }
  });
  board.lanes.forEach((lane) => {
    const siblings = laneSiblings(board.lanes, lane.id);
    const before = siblings[siblings.indexOf(lane) - 1];
    if (before === undefined) {
      return;
    }
    const [left, right] = [placed.lanes.get(before.id), placed.lanes.get(lane.id)];
    if (!left || !right || Math.abs(left.x + left.width + LANE_GAP - right.x) > 0.01) {
      found.push(`lane ${lane.id} does not follow the lane before it`);
      return;
    }
    const gap = { x: left.x + left.width, y: left.y, width: LANE_GAP, height: left.height };
    for (const [id, points] of placed.edges) {
      if (segmentsOf(points).some((piece) => piece.from.x === piece.to.x && crosses(piece, gap))) {
        found.push(`${id} runs down between two lanes`);
      }
    }
  });

  const pieces = new Map([...placed.edges].map(([id, points]) => [id, segmentsOf(points)]));
  for (const edge of board.edges) {
    const points = placed.edges.get(edge.id) ?? [];
    const own = pieces.get(edge.id) ?? [];
    const meets = (point: Point | undefined, id: string, bottom: boolean) => {
      const rect = rectOf(id);
      const at = (side: number) => point !== undefined && Math.abs(point.y - side) < 0.01;
      // An edge of a node in no lane may be turned round, to leave at the top,
      // and so may any edge on a board with groups.
      const eitherSide = laneOf.get(id) === null || board.groups.length > 0;
      return (
        point !== undefined &&
        point.x > rect.x &&
        point.x < rect.x + rect.width &&
        ((at(rect.y) && (eitherSide || !bottom)) ||
          (at(rect.y + rect.height) && (eitherSide || bottom)))
      );
    };
    // An edge from a node to itself leaves at one side, and comes back in above.
    const isLoop = (id: string) => {
      const rect = rectOf(id);
      const [start, end] = [points[0], points[points.length - 1]];
      return (
        points.length > 2 &&
        [rect.x, rect.x + rect.width].some((side) =>
          [start, end].every(({ x }) => Math.abs(x - side) < 0.01),
        ) &&
        rect.y < end.y &&
        end.y < start.y &&
        start.y < rect.y + rect.height
      );
    };
    const isJoined =
      edge.from === edge.to
        ? isLoop(edge.from)
        : meets(points[0], edge.from, true) && meets(points.at(-1), edge.to, false);
    if (!isJoined) {
      found.push(`${edge.id} does not join ${edge.from} to ${edge.to}`);
    }
    if (own.some(({ from, to }) => from.x !== to.x && from.y !== to.y)) {
      found.push(`${edge.id} is not orthogonal`);
    }
    for (const [id, rect] of nodes) {
      if (own.some((piece) => crosses(piece, rect))) {
        found.push(`${edge.id} runs through ${id}`);
      }
    }
    for (const [other, theirs] of pieces) {
      if (
        other > edge.id &&
        own.some((piece) => theirs.some((their) => runTogether(piece, their) > 1))
      ) {
        found.push(`${edge.id} and ${other} run along one another`);
      }
    }
  }
  for (const [edge, label] of placeLabels(placed.edges, sizes.edgeLabels, placed)) {
    for (const [id, rect] of nodes) {
      if (boxesOverlap(label, rect)) {
        found.push(`the label of ${edge} covers ${id}`);
      }
    }
  }
  return found;
}
