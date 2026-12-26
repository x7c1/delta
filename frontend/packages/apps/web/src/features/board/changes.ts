import type { Board } from '@delta/wire-gen';

/**
 * The ids of some of a board's nodes and edges: those a new version added or
 * changed (see {@link boardChanges}), or those being removed (see
 * `Removals`).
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
 * the same id with another label, note, lane or group (a node) or another label,
 * `from` or `to` (an edge). A removed id is in neither set.
 */
export function boardChanges(previous: Board, next: Board): BoardChanges {
  const nodesBefore = new Map(previous.nodes.map((node) => [node.id, node]));
  const edgesBefore = new Map(previous.edges.map((edge) => [edge.id, edge]));
  const nodes = next.nodes.filter((node) => {
    const before = nodesBefore.get(node.id);
    return (
      before === undefined ||
      before.label !== node.label ||
      before.note !== node.note ||
      before.lane !== node.lane ||
      before.group !== node.group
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

/** Whether `changes` names no node and no edge. */
export function isEmpty(changes: BoardChanges): boolean {
  return changes.nodes.size === 0 && changes.edges.size === 0;
}
