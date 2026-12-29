import type { Graph, GraphEdge, GraphNode } from './graph';

/**
 * What edges join, at any depth, among the things directly in one frame, or in
 * none. A thing that no edge joins to another is a part by itself.
 */
export interface Part {
  /** The ids of those things, in the graph's order. */
  members: string[];
  /** Whether no edge leads from it out of the frame. */
  closed: boolean;
}

/** Which nodes of a graph are in which, and what its edges join there. */
export interface Nesting {
  node(id: string): GraphNode;
  /** Whether nothing is in the node `id`. */
  isLeaf(id: string): boolean;
  /** The parts of `frame`, or of what is in no frame, each where its first member is in the graph's order. */
  partsOf(frame: string | undefined): Part[];
  /** The nodes in `ids`, in the graph's order. */
  inOrder(ids: ReadonlySet<string>): GraphNode[];
  /** The edges with both ends in `ids`. */
  edgesAmong(ids: ReadonlySet<string>): GraphEdge[];
}

export function nestingOf(graph: Graph): Nesting {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const held = new Map<string | undefined, string[]>();
  for (const { id, parent } of graph.nodes) {
    const beside = held.get(parent);
    if (beside === undefined) {
      held.set(parent, [id]);
    } else {
      beside.push(id);
    }
  }
  /** The node each port is on. */
  const owners = new Map(
    graph.nodes.flatMap(({ id, ports = [] }) => ports.map((port) => [port.id, id] as const)),
  );
  const nodeAt = (end: string) => owners.get(end) ?? end;

  const node = (id: string): GraphNode => {
    const found = nodes.get(id);
    if (found === undefined) {
      throw new Error(`no node ${id} in the graph`);
    }
    return found;
  };
  /** The node directly in `frame`, or in no frame, that is or holds the end `end` of an edge; none outside `frame`. */
  const memberAt = (frame: string | undefined, end: string): string | undefined => {
    let at: string | undefined = nodeAt(end);
    while (at !== undefined && node(at).parent !== frame) {
      at = node(at).parent;
    }
    return at;
  };
  const partsOf = (frame: string | undefined): Part[] => {
    const parts = new Map<string, Part>(
      (held.get(frame) ?? []).map((id) => [id, { members: [id], closed: true }]),
    );
    for (const { from, to } of graph.edges) {
      const [one, other] = [from, to].map((end) => {
        const member = memberAt(frame, end);
        return member === undefined ? undefined : parts.get(member);
      });
      if (one !== undefined && other !== undefined && one !== other) {
        one.members.push(...other.members);
        one.closed &&= other.closed;
        other.members.forEach((member) => parts.set(member, one));
      } else if (one === undefined || other === undefined) {
        for (const part of [one, other]) {
          if (part !== undefined) {
            part.closed = false;
          }
        }
      }
    }
    const order = new Map([...parts.keys()].map((id, index) => [id, index]));
    const inOrder = (a: string, b: string) => (order.get(a) ?? 0) - (order.get(b) ?? 0);
    return [...new Set(parts.values())].map(({ members, closed }) => ({
      members: [...members].sort(inOrder),
      closed,
    }));
  };
  return {
    node,
    isLeaf: (id) => !held.has(id),
    partsOf,
    inOrder: (ids) => graph.nodes.filter(({ id }) => ids.has(id)),
    edgesAmong: (ids) =>
      graph.edges.filter(({ from, to }) => ids.has(nodeAt(from)) && ids.has(nodeAt(to))),
  };
}
