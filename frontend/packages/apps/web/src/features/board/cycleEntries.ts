import type { GraphEdge } from './graph';

/**
 * The boxes a diagram with a cycle starts from. ELK's layered algorithm breaks
 * a cycle where it sees fit, which can leave the box the diagram starts from —
 * `Internet` in `Internet → ALB → … → NAT → Internet` — in the middle, and the
 * next box at the top. So the box each such cycle starts from is told apart
 * here, and laid out in the first layer.
 */

/**
 * The entry of each cycle nothing leads into: of the nodes that reach one
 * another along `edges` (more than one of them), with no edge into them from
 * any other node, the first in `nodes`, which are in the board's order. A
 * graph without cycles has none, and a cycle something else leads into is
 * entered from there.
 */
export function cycleEntries(
  nodes: readonly string[],
  edges: readonly Pick<GraphEdge, 'from' | 'to'>[],
): Set<string> {
  const component = componentsOf(nodes, edges);
  const size = new Map<number, number>();
  for (const at of component.values()) {
    size.set(at, (size.get(at) ?? 0) + 1);
  }
  const entered = new Set<number>();
  for (const { from, to } of edges) {
    const [source, target] = [component.get(from), component.get(to)];
    if (source !== undefined && target !== undefined && source !== target) {
      entered.add(target);
    }
  }
  const entries = new Set<string>();
  const seen = new Set<number>();
  for (const node of nodes) {
    const at = component.get(node) as number;
    if (!seen.has(at) && (size.get(at) ?? 0) > 1 && !entered.has(at)) {
      entries.add(node);
    }
    seen.add(at);
  }
  return entries;
}

/**
 * The strongly connected component of each of `nodes`, by a number of its
 * own: Tarjan's algorithm, walked with a stack of its own rather than by
 * recursion, so that a long chain does not overflow the call stack.
 */
function componentsOf(
  nodes: readonly string[],
  edges: readonly Pick<GraphEdge, 'from' | 'to'>[],
): Map<string, number> {
  const next = new Map<string, string[]>(nodes.map((node) => [node, []]));
  for (const { from, to } of edges) {
    if (next.has(to)) {
      next.get(from)?.push(to);
    }
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const component = new Map<string, number>();
  let components = 0;
  for (const start of nodes) {
    if (index.has(start)) {
      continue;
    }
    const walk = [{ node: start, child: 0 }];
    const enter = (node: string) => {
      index.set(node, index.size);
      low.set(node, index.get(node) as number);
      stack.push(node);
      onStack.add(node);
    };
    enter(start);
    for (let at = walk.at(-1); at !== undefined; at = walk.at(-1)) {
      const after = (next.get(at.node) ?? [])[at.child];
      at.child += 1;
      if (after !== undefined) {
        if (!index.has(after)) {
          enter(after);
          walk.push({ node: after, child: 0 });
        } else if (onStack.has(after)) {
          low.set(at.node, Math.min(low.get(at.node) as number, index.get(after) as number));
        }
        continue;
      }
      walk.pop();
      const parent = walk.at(-1);
      if (parent !== undefined) {
        low.set(parent.node, Math.min(low.get(parent.node) as number, low.get(at.node) as number));
      }
      if (low.get(at.node) === index.get(at.node)) {
        for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
          onStack.delete(member);
          component.set(member, components);
          if (member === at.node) {
            break;
          }
        }
        components += 1;
      }
    }
  }
  return component;
}
