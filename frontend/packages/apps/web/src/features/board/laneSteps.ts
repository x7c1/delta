import type { Board, BoardEdge } from '@delta/wire-gen';
import { cycleEntries } from './cycleEntries';

/**
 * The step of every node in a lane, from 0 at the top: the row it stands on.
 * `laneOf` gives the lane of each of those nodes.
 *
 * A node's step is one more than the highest step among the nodes in lanes
 * with an edge to it. Two kinds of edge are steps back and do not count. One
 * is an edge into the entry of a cycle, which the whole board's nodes and
 * edges decide (see `cycleEntries`), so that the entry comes first whatever
 * order the edges are written in. The other is, among the remaining edges, one
 * that would close a cycle with the edges before it, in the board's order. The
 * nodes with no edge to or from another node in a lane come after the rest of
 * their lane, one to a step, in the board's order.
 */
export function stepsOf(
  board: Board,
  laneOf: ReadonlyMap<string, number>,
): Map<string, number> {
  const edges = board.edges.filter(
    ({ from, to }) => from !== to && laneOf.has(from) && laneOf.has(to),
  );
  const joined = new Set(edges.flatMap(({ from, to }) => [from, to]));
  const entries = cycleEntries(
    board.nodes.map((node) => node.id),
    board.edges,
  );
  const steps = highestSteps(
    joined,
    withoutStepsBack(edges.filter(({ to }) => !entries.has(to))),
  );

  const nextFree = new Map<number, number>();
  for (const [id, step] of steps) {
    const lane = laneOf.get(id) as number;
    nextFree.set(lane, Math.max(nextFree.get(lane) ?? 0, step + 1));
  }
  for (const { id } of board.nodes) {
    const lane = laneOf.get(id);
    if (lane !== undefined && !joined.has(id)) {
      const step = nextFree.get(lane) ?? 0;
      steps.set(id, step);
      nextFree.set(lane, step + 1);
    }
  }
  return steps;
}

/** `edges` without each one that closes a cycle with those kept before it. */
function withoutStepsBack(edges: readonly BoardEdge[]): Map<string, Set<string>> {
  const next = new Map<string, Set<string>>();
  for (const { from, to } of edges) {
    if (!reaches(next, to, from)) {
      const after = next.get(from) ?? new Set<string>();
      after.add(to);
      next.set(from, after);
    }
  }
  return next;
}

/** Whether `next` leads from `start` to `goal`. */
function reaches(
  next: ReadonlyMap<string, ReadonlySet<string>>,
  start: string,
  goal: string,
): boolean {
  const seen = new Set([start]);
  // A set yields what is added to it while it is walked.
  for (const id of seen) {
    if (id === goal) {
      return true;
    }
    for (const after of next.get(id) ?? []) {
      seen.add(after);
    }
  }
  return false;
}

/** The length of the longest path of `next`, which has no cycle, to each id. */
function highestSteps(
  ids: ReadonlySet<string>,
  next: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, number> {
  const steps = new Map([...ids].map((id) => [id, 0]));
  const waitingFor = new Map([...ids].map((id) => [id, 0]));
  for (const after of next.values()) {
    for (const id of after) {
      waitingFor.set(id, (waitingFor.get(id) ?? 0) + 1);
    }
  }
  const settled = [...ids].filter((id) => waitingFor.get(id) === 0);
  // `settled` grows while it is walked, until every id is in it.
  for (const id of settled) {
    for (const after of next.get(id) ?? []) {
      steps.set(after, Math.max(steps.get(after) ?? 0, (steps.get(id) ?? 0) + 1));
      const left = (waitingFor.get(after) ?? 0) - 1;
      waitingFor.set(after, left);
      if (left === 0) {
        settled.push(after);
      }
    }
  }
  return steps;
}
