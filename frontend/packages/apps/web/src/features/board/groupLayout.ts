import type { Board, BoardLane } from '@delta/wire-gen';
import { backEdges } from './backEdges';
import { labelBoxOf, labelRoomOf } from './edgeLabels';
import type { Point, Rect, Size } from './geometry';
import type { Graph, GraphNode, PlacedGraph } from './graph';
import { GROUP_HEADER, NAME_INSET, placeName } from './groupName';
import { tidy, type BoardSizes, type LaneGrid } from './laneGrid';
import { largest, type PlacedLanes } from './laneLayout';
import { layoutUncrossedGrid } from './laneOrder';
import { squared, straightened } from './routes';

/**
 * Laying out a board that has groups: each group is a frame around what it
 * holds, one inside another as the groups are.
 */

/** A group laid out: its frame, and the box of its name in it. */
export interface PlacedGroup {
  frame: Rect;
  name: Rect;
}

/** A board with groups laid out: what `BoardLayout` holds, before it is shifted. */
export interface PlacedGroups extends PlacedLanes {
  groups: Map<string, PlacedGroup>;
}

/** The space between a frame and what is in it, px; half as much below the strip with its name. */
const FRAME_PADDING = 16;
/** The height an empty group's frame has under its name, px. */
const EMPTY_HEIGHT = 32;
/** The least width of a frame, px, so that an empty one still looks like one. */
const LEAST_WIDTH = 120;

/*
 * The ids of the graph handed to `placeAround`. Board ids are unique only
 * within their kind, so each starts with what it is of.
 */
const nodeId = (node: string) => `node:${node}`;
const groupId = (group: string) => `group:${group}`;
/** The grid of the lanes directly in `group`, or in no group. */
const gridId = (group: string | null) => (group === null ? 'grid' : `grid:${group}`);
/** Where an edge leaves the grid it starts in, and enters the one it ends in. */
const exitId = (edge: string) => `exit:${edge}`;
const entryId = (edge: string) => `entry:${edge}`;

/**
 * Lay out a board that has groups. `placeAround` lays the nested frames out
 * (see `groupWrap.ts`); it is also given the largest room kept for a label on
 * the edges it routes (see `labelRoomOf`), to leave room for.
 *
 * The lanes directly in one group, and those in no group, each make a grid (see
 * `layoutUncrossedGrid`), which `placeAround` sees as one node, with a fixed
 * port for each edge that crosses its border. The parts of such an edge inside
 * and outside the grid meet at its port.
 *
 * The edges that lead back up between what one frame holds, the edges into a
 * cycle's entry among them, are turned round first (see `backEdges`), and their
 * routes turned back after.
 */
export async function layoutWithGroups(
  board: Board,
  sizes: BoardSizes,
  placeAround: (graph: Graph, label: Size | null) => Promise<PlacedGraph>,
): Promise<PlacedGroups> {
  const laneOf = new Map(board.lanes.map((lane) => [lane.id, lane]));
  /** What each node is laid out as in the frames: the grid of its lane, or itself. */
  const members = new Map(
    board.nodes.map((node) => {
      const lane = node.lane === null ? undefined : laneOf.get(node.lane);
      return [node.id, lane === undefined ? nodeId(node.id) : gridId(lane.group)];
    }),
  );
  const memberOf = (node: string) => members.get(node) ?? nodeId(node);
  const parents = parentsOf(board, members);
  const turned = backEdges(
    board.nodes.map((node) => node.id),
    board.edges,
    memberOf,
    parents,
  );
  const edges = board.edges.map((edge) =>
    turned.has(edge.id) ? { ...edge, from: edge.to, to: edge.from } : edge,
  );

  const grids = new Map<string, LaneGrid>(
    [...lanesByGrid(board.lanes)].map(([id, lanes]) => [
      id,
      layoutUncrossedGrid({ ...board, lanes, edges }, sizes),
    ]),
  );
  const outer = edges
    .filter(({ from, to }) => memberOf(from) !== memberOf(to) || !grids.has(memberOf(from)))
    .map(({ id, from, to }) => ({
      id,
      from: grids.has(memberOf(from)) ? exitId(id) : nodeId(from),
      to: grids.has(memberOf(to)) ? entryId(id) : nodeId(to),
      labelBox: labelBoxOf(sizes, id, turned.has(id) ? 'to' : 'from'),
    }));
  const inside: GraphNode[] = [
    ...board.nodes.flatMap(({ id }) =>
      grids.has(memberOf(id))
        ? []
        : [{ id: nodeId(id), ...(sizes.nodes.get(id) ?? { width: 0, height: 0 }) }],
    ),
    ...[...grids].map(([id, grid]) => gridNode(id, grid)),
  ];
  const holding = new Set(parents.values());
  const placed = await placeAround(
    {
      nodes: [
        ...board.groups.map(({ id }) =>
          frameNode(groupId(id), sizes.groupNames.get(id), holding.has(groupId(id))),
        ),
        ...inside,
      ].map((node) => ({ ...node, parent: parents.get(node.id) })),
      edges: outer,
    },
    largest(outer.flatMap(({ id }) => labelRoomOf(sizes, id) ?? [])),
  );
  // An edge runs into the frames that hold something, so those do not block it.
  const solid = new Map([...placed.nodes].filter(([id]) => !holding.has(id)));
  const routes = straightened({ nodes: solid, edges: placed.edges }, outer);

  const result: PlacedGroups = {
    nodes: new Map(),
    edges: new Map(),
    lanes: new Map(),
    groups: new Map(),
  };
  const inGrid = (id: string) => {
    const at = placed.nodes.get(id) ?? { x: 0, y: 0 };
    return <T extends Point>(item: T): T => ({ ...item, x: item.x + at.x, y: item.y + at.y });
  };
  for (const { id } of board.nodes) {
    const member = memberOf(id);
    const rect = grids.get(member)?.nodes.get(id);
    const at = rect === undefined ? placed.nodes.get(member) : inGrid(member)(rect);
    if (at !== undefined) {
      result.nodes.set(id, at);
    }
  }
  for (const [id, grid] of grids) {
    for (const [lane, band] of grid.lanes) {
      result.lanes.set(lane, inGrid(id)(band));
    }
  }
  for (const { id, from, to } of edges) {
    const within = (member: string) => grids.get(member)?.edges.get(id)?.map(inGrid(member)) ?? [];
    const outside = routes.get(id);
    const points =
      outside === undefined
        ? within(memberOf(from))
        : // The grids' arithmetic and `placeAround`'s round differently, which
          // would otherwise leave a run across a port slightly slanted.
          tidy(squared([...within(memberOf(from)), ...outside, ...within(memberOf(to))]));
    result.edges.set(id, turned.has(id) ? points.reverse() : points);
  }
  for (const { id } of board.groups) {
    const frame = placed.nodes.get(groupId(id));
    if (frame !== undefined) {
      const size = sizes.groupNames.get(id) ?? { width: 0, height: 0 };
      result.groups.set(id, { frame, name: placeName(frame, size) });
    }
  }
  return result;
}

/** The lanes of each grid: those directly in one group, or in none, in the board's order. */
function lanesByGrid(lanes: readonly BoardLane[]): Map<string, BoardLane[]> {
  const grids = new Map<string, BoardLane[]>();
  for (const lane of lanes) {
    const id = gridId(lane.group);
    grids.set(id, [...(grids.get(id) ?? []), lane]);
  }
  return grids;
}

/** The frame that each group, grid and node in no lane is directly in, if any. */
function parentsOf(board: Board, members: ReadonlyMap<string, string>): Map<string, string> {
  const directly: [string, string | null][] = [
    ...board.groups.map(({ id, group }): [string, string | null] => [groupId(id), group]),
    ...board.lanes.map(({ group }): [string, string | null] => [gridId(group), group]),
    ...board.nodes
      .filter(({ id }) => members.get(id) === nodeId(id))
      .map(({ id, group }): [string, string | null] => [nodeId(id), group]),
  ];
  return new Map(
    directly.flatMap(([id, group]) => (group === null ? [] : [[id, groupId(group)] as const])),
  );
}

function frameNode(id: string, name: Size | undefined, holds: boolean): GraphNode {
  return {
    id,
    width: Math.max(LEAST_WIDTH, (name?.width ?? 0) + 2 * NAME_INSET),
    height: GROUP_HEADER + (holds ? 0 : EMPTY_HEIGHT),
    padding: {
      top: GROUP_HEADER + FRAME_PADDING / 2,
      left: FRAME_PADDING,
      right: FRAME_PADDING,
      bottom: FRAME_PADDING,
    },
    name: name && placeName({ x: 0, y: 0 }, name),
    composite: true,
  };
}

/** A grid as one node, with a port for each edge that crosses its border. */
function gridNode(id: string, { width, height, crossings }: LaneGrid): GraphNode {
  if (crossings.size === 0) {
    return { id, width, height, composite: true };
  }
  return {
    id,
    width,
    height,
    ports: [...crossings].map(([edge, at]) => ({
      id: at.side === 'top' ? entryId(edge) : exitId(edge),
      ...at,
    })),
    composite: true,
  };
}
