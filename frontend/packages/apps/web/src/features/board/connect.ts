import type { Board } from '@delta/wire-gen';
import { isNode } from './items';
import type { Point } from './layout';
import type { PlacedBoard } from './useBoardLayout';

/**
 * Whether connecting the node `from` to the node `to` of `board` adds an
 * edge: both are on the board, they are different nodes, and no edge already
 * runs from `from` to `to` (one the other way does not count).
 */
export function canConnect(board: Board, from: string, to: string): boolean {
  return (
    from !== to &&
    board.nodes.some((node) => node.id === from) &&
    board.nodes.some((node) => node.id === to) &&
    !board.edges.some((edge) => edge.from === from && edge.to === to)
  );
}

/**
 * The node of `placed` a connection dragged from the node `from` would join
 * if dropped at `point` (flow coordinates): the node whose box holds the
 * point, while connecting to it adds an edge. A draft and what is being
 * removed are not on the board as far as connecting goes. `null` when there
 * is no such node.
 */
export function connectTargetAt(placed: PlacedBoard, from: string, point: Point): string | null {
  const { removing } = placed;
  for (const [id, rect] of placed.layout.nodes) {
    if (
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height
    ) {
      const live: Board = {
        ...placed.board,
        nodes: placed.board.nodes.filter(
          (node) => !isNode(placed.draft, node.id) && !removing.nodes.has(node.id),
        ),
        edges: placed.board.edges.filter((edge) => !removing.edges.has(edge.id)),
      };
      return canConnect(live, from, id) ? id : null;
    }
  }
  return null;
}
