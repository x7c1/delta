import { cycleEntries } from './cycleEntries';
import type { GraphEdge } from './graph';

/**
 * The edges that lead back up a board with groups. ELK puts a frame above
 * another by the edges between them, and `ALB → App` with `App → NAT` runs both
 * ways between the frames `public` and `private`, though it is no cycle of
 * nodes. ELK would then choose by itself which of the two goes on top, often the
 * wrong one, and lead the other edges far around. So the edges that point back
 * are chosen here, and turned round for ELK.
 */

/**
 * The most members (see {@link backEdges}) that are ordered by trying every set
 * of them. Each one more doubles the time, which is a few milliseconds here and
 * holds up the page, as this does not run in ELK's worker.
 */
const MAX_ORDERED = 14;

/**
 * What an edge pointing back costs an order of members, where a pair of them out
 * of the order given costs 1. It must be more than the number of pairs that
 * `MAX_ORDERED` members have, so that pairs only decide between orders with
 * equally many edges pointing back.
 */
const EDGE_COST = 128;

/**
 * The ids of the edges to turn round. For the board itself and for each frame,
 * the members are what is directly in it, and each edge runs between the two
 * its ends are in; see {@link fewestBackEdges} for the choice among them.
 *
 * An edge into the entry of a cycle, which the whole board's nodes and edges
 * decide (see `cycleEntries`), is turned round when it runs between members,
 * and the choice at its level is made with it turned and weighed above the
 * level's other edges. Should the choice turn it back all the same, it runs its
 * own way again, so that no level is left with a cycle. Chosen frame
 * by frame alone, the edge back could fall elsewhere along a cycle that runs
 * through nested frames, and another box would look like the start to ELK.
 * An edge into an entry within one member is left to that member: a grid
 * puts the entry first by its own steps.
 *
 * `nodes` are what the edges run between, in the board's order. `memberOf` gives
 * the member a node is laid out as: the grid of its lane, or itself when it is
 * in none. `parentOf` gives the frame each member is directly in, and none for
 * one in no frame.
 */
export function backEdges(
  nodes: readonly string[],
  edges: readonly GraphEdge[],
  memberOf: (node: string) => string,
  parentOf: ReadonlyMap<string, string>,
): Set<string> {
  /** What `node` is in, from the outermost frame to the member that stands for it. */
  const pathTo = (node: string): string[] => {
    const path: string[] = [];
    for (let at: string | undefined = memberOf(node); at !== undefined; at = parentOf.get(at)) {
      path.push(at);
    }
    return path.reverse();
  };
  const paths = new Map(nodes.map((node) => [node, pathTo(node)]));

  const entries = cycleEntries(nodes, edges);
  const intoEntries = new Set<string>();
  const levels = new Map<string | undefined, GraphEdge[]>();
  for (const { id, from, to } of edges) {
    const [one, other] = [paths.get(from) ?? [], paths.get(to) ?? []];
    const depth = one.findIndex((member, index) => member !== other[index]);
    if (depth === -1) {
      continue;
    }
    if (entries.has(to)) {
      intoEntries.add(id);
      append(levels, one[depth - 1], { id, from: other[depth], to: one[depth] });
    } else {
      append(levels, one[depth - 1], { id, from: one[depth], to: other[depth] });
    }
  }

  const met = new Map<string, number>();
  for (const node of readingOrder(nodes, edges)) {
    for (const member of paths.get(node) ?? []) {
      if (!met.has(member)) {
        met.set(member, met.size);
      }
    }
  }
  const turned = new Set(intoEntries);
  for (const level of levels.values()) {
    const joined = [...new Set(level.flatMap(({ from, to }) => [from, to]))];
    joined.sort((a, b) => (met.get(a) ?? 0) - (met.get(b) ?? 0));
    // An edge into an entry counts as more edges than the rest of the level
    // together, so that an order that turns it back loses to one that does not.
    const weight = level.filter(({ id }) => !intoEntries.has(id)).length + 1;
    const weighted = level.flatMap((edge) =>
      intoEntries.has(edge.id) ? Array.from({ length: weight }, () => edge) : [edge],
    );
    for (const id of fewestBackEdges(joined, weighted)) {
      if (intoEntries.has(id)) {
        turned.delete(id);
      } else {
        turned.add(id);
      }
    }
  }
  return turned;
}

/** Add `item` to the list `lists` has for `key`. */
function append<K, T>(lists: Map<K, T[]>, key: K, item: T): void {
  const list = lists.get(key);
  if (list === undefined) {
    lists.set(key, [item]);
  } else {
    list.push(item);
  }
}

/**
 * The order in which a reader meets `nodes`: breadth first along the edges,
 * from the nodes nothing points at, then from any left over; in the order
 * given where the edges leave it open.
 */
function readingOrder(nodes: readonly string[], edges: readonly GraphEdge[]): Set<string> {
  const next = new Map<string, string[]>();
  const pointedAt = new Set<string>();
  for (const { from, to } of edges) {
    if (from !== to) {
      append(next, from, to);
      pointedAt.add(to);
    }
  }
  const met = new Set<string>();
  const walkFrom = (starts: readonly string[]) => {
    const queue = starts.filter((node) => !met.has(node));
    queue.forEach((node) => met.add(node));
    // `queue` grows while it is walked.
    for (const node of queue) {
      for (const after of next.get(node) ?? []) {
        if (!met.has(after)) {
          met.add(after);
          queue.push(after);
        }
      }
    }
  };
  walkFrom(nodes.filter((node) => !pointedAt.has(node)));
  nodes.forEach((node) => walkFrom([node]));
  return met;
}

/**
 * The ids of the edges that point back in the best order of `members`: the one
 * with the fewest such edges, and of those the one with the fewest pairs out
 * of the order given. With more than {@link MAX_ORDERED} members, the edges
 * that close a cycle in a depth-first walk instead, which may be more.
 */
export function fewestBackEdges(
  members: readonly string[],
  edges: readonly GraphEdge[],
): Set<string> {
  if (members.length > MAX_ORDERED) {
    return closingEdges(members, edges);
  }
  const place = bestOrder(members, edges);
  return new Set(
    edges
      .filter(({ from, to }) => (place.get(from) ?? 0) > (place.get(to) ?? 0))
      .map(({ id }) => id),
  );
}

/**
 * The place of each of `members` in their best order. Every set of members,
 * as a bit mask, is tried as the first ones: its cheapest order is that of the
 * set without some member, followed by that member.
 */
function bestOrder(
  members: readonly string[],
  edges: readonly GraphEdge[],
): Map<string, number> {
  const index = new Map(members.map((id, at) => [id, at]));
  // Per member, how many of its edges lead to each other member.
  const leads = members.map(() => new Map<number, number>());
  for (const { from, to } of edges) {
    const [source, target] = [index.get(from), index.get(to)];
    if (source !== undefined && target !== undefined && source !== target) {
      leads[source].set(1 << target, (leads[source].get(1 << target) ?? 0) + 1);
    }
  }
  const targets = leads.map((counts) => [...counts]);

  const sets = 1 << members.length;
  const cost = new Int32Array(sets);
  const last = new Int8Array(sets);
  for (let set = 1; set < sets; set += 1) {
    let least = Infinity;
    // How many of the set stand after `member` in the order given.
    let after = 0;
    for (let member = members.length - 1; member >= 0; member -= 1) {
      const bit = 1 << member;
      if ((set & bit) === 0) {
        continue;
      }
      let total = cost[set ^ bit] + after;
      for (const [target, count] of targets[member]) {
        if ((set & target) !== 0) {
          total += count * EDGE_COST;
        }
      }
      if (total < least) {
        least = total;
        last[set] = member;
      }
      after += 1;
    }
    cost[set] = least;
  }

  const place = new Map<string, number>();
  let set = sets - 1;
  for (let at = members.length - 1; at >= 0; at -= 1) {
    place.set(members[last[set]], at);
    set ^= 1 << last[set];
  }
  return place;
}

/** The edges that lead back to a member still being walked, in a depth-first walk. */
function closingEdges(members: readonly string[], edges: readonly GraphEdge[]): Set<string> {
  const out = new Map<string, GraphEdge[]>(members.map((id) => [id, []]));
  for (const edge of edges) {
    out.get(edge.from)?.push(edge);
  }
  const closing = new Set<string>();
  const state = new Map<string, 'open' | 'done'>();
  for (const start of members) {
    if (state.has(start)) {
      continue;
    }
    state.set(start, 'open');
    const open = [{ id: start, next: 0 }];
    for (let at = open.at(-1); at !== undefined; at = open.at(-1)) {
      const edge = out.get(at.id)?.[at.next];
      at.next += 1;
      if (edge === undefined) {
        state.set(at.id, 'done');
        open.pop();
      } else if (state.get(edge.to) === 'open') {
        closing.add(edge.id);
      } else if (!state.has(edge.to)) {
        state.set(edge.to, 'open');
        open.push({ id: edge.to, next: 0 });
      }
    }
  }
  return closing;
}
