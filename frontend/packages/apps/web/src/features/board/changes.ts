import type { Board } from '@delta/wire-gen';

/**
 * The ids of some of a board's nodes and edges: those a new version added or
 * changed (see {@link boardChanges}), or those it removed (see
 * {@link boardRemovals}).
 */
export interface BoardChanges {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

/** No node and no edge. */
export const NO_CHANGES: BoardChanges = { nodes: new Set(), edges: new Set() };

/**
 * What `next` added or changed since `previous`, the version of the same board
 * the reader saw last, by node and edge id: an id `previous` did not have, or
 * the same id with another label or note (a node) or another label, `from` or
 * `to` (an edge). A removed id is in neither set (see {@link boardRemovals}).
 */
export function boardChanges(previous: Board, next: Board): BoardChanges {
  const nodesBefore = new Map(previous.nodes.map((node) => [node.id, node]));
  const edgesBefore = new Map(previous.edges.map((edge) => [edge.id, edge]));
  const nodes = next.nodes.filter((node) => {
    const before = nodesBefore.get(node.id);
    return (
      before === undefined ||
      before.label !== node.label ||
      before.note !== node.note
    );
  });
  const edges = next.edges.filter((edge) => {
    const before = edgesBefore.get(edge.id);
    return (
      before === undefined ||
      before.label !== edge.label ||
      before.from !== edge.from ||
      before.to !== edge.to
    );
  });
  return {
    nodes: new Set(nodes.map((node) => node.id)),
    edges: new Set(edges.map((edge) => edge.id)),
  };
}

/**
 * What `next` removed since `previous`, by node and edge id: an id `previous`
 * had that `next` does not. A removed node takes the edges touching it with
 * it, so those edges are reported as removed too, even when `next` reuses an
 * edge's id for one joining other nodes: the route that touched the removed
 * node is gone either way.
 */
export function boardRemovals(previous: Board, next: Board): BoardChanges {
  const nodesAfter = new Set(next.nodes.map((node) => node.id));
  const edgesAfter = new Set(next.edges.map((edge) => edge.id));
  const nodes = previous.nodes
    .map((node) => node.id)
    .filter((id) => !nodesAfter.has(id));
  const removedNodes = new Set(nodes);
  const edges = previous.edges
    .filter(
      (edge) =>
        !edgesAfter.has(edge.id) ||
        removedNodes.has(edge.from) ||
        removedNodes.has(edge.to),
    )
    .map((edge) => edge.id);
  return { nodes: removedNodes, edges: new Set(edges) };
}

/** Whether `changes` names no node and no edge. */
export function isEmpty(changes: BoardChanges): boolean {
  return changes.nodes.size === 0 && changes.edges.size === 0;
}
