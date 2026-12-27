import type { Board, BoardEdge, BoardNode } from '@delta/wire-gen';
import type { BoardChanges } from './changes';

/**
 * How long a removed node or edge stays where it was before the board closes
 * up without it, ms (board.css fades it out by then).
 */
export const REMOVAL_MS = 2_000;

/** A removed node or edge still shown, and the removal it belongs to. */
interface Lingering<T> {
  item: T;
  /** The removal that started it, which ends it when its time is up. */
  removal: number;
}

/** What to lay out for a version of the board (see {@link Removals.take}). */
export interface WithRemovals {
  /** The version, with what is being removed merged back in. */
  board: Board;
  /** The ids in `board` that are being removed. */
  removing: BoardChanges;
}

/**
 * The nodes and edges of one board that versions removed and the pane still
 * shows where they were, each for {@link REMOVAL_MS} from the version that
 * removed it. When a removal's time is up its nodes and edges are dropped and
 * `onExpire` is called, so the board is laid out again without them.
 */
export class Removals {
  private readonly nodes = new Map<string, Lingering<BoardNode>>();
  private readonly edges = new Map<string, Lingering<BoardEdge>>();
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private removals = 0;
  /** The version last taken in; `null` before the first. */
  private last: Board | null = null;

  constructor(private readonly onExpire: () => void) {}

  /**
   * Take in `next`, the board's newest version, given `shown`, the board on
   * screen (what is being removed included), or `null` when nothing is shown
   * yet. What the version before `next` had, `shown` shows, and `next` lacks
   * starts being removed now; what `next` has again stops being removed at
   * once. Nothing is removed in place before a board is shown.
   *
   * Returns `next` with everything still being removed merged back in, in
   * the order `shown` had, so a layout of it keeps the picture as it was;
   * an edge is merged back only while both its ends are on the board. A node
   * keeps its lane or its group. A removed lane or group goes at once, and a
   * node that was in it is then in the innermost group left around it.
   */
  take(next: Board, shown: Board | null): WithRemovals {
    const previous = this.last;
    this.last = next;
    const nextNodes = new Set(next.nodes.map((node) => node.id));
    const nextEdges = new Set(next.edges.map((edge) => edge.id));
    for (const id of nextNodes) {
      this.nodes.delete(id);
    }
    for (const id of nextEdges) {
      this.edges.delete(id);
    }
    if (previous !== null && shown !== null) {
      const shownNodes = new Set(shown.nodes.map((node) => node.id));
      const shownEdges = new Set(shown.edges.map((edge) => edge.id));
      this.start(
        previous.nodes.filter(
          (node) => !nextNodes.has(node.id) && shownNodes.has(node.id),
        ),
        previous.edges.filter(
          (edge) => !nextEdges.has(edge.id) && shownEdges.has(edge.id),
        ),
      );
    }
    if (shown === null || (this.nodes.size === 0 && this.edges.size === 0)) {
      return { board: next, removing: { nodes: new Set(), edges: new Set() } };
    }
    if (previous !== null) {
      for (const lingering of this.nodes.values()) {
        lingering.item = heldBy(next, previous, lingering.item);
      }
    }
    const nodes = inOrder(shown.nodes, next.nodes, this.nodes);
    const present = new Set(nodes.map((node) => node.id));
    const edges = inOrder(shown.edges, next.edges, this.edges).filter(
      (edge) => present.has(edge.from) && present.has(edge.to),
    );
    return {
      board: { ...next, nodes, edges },
      removing: {
        nodes: new Set(nodes.filter((node) => this.nodes.has(node.id)).map((node) => node.id)),
        edges: new Set(edges.filter((edge) => this.edges.has(edge.id)).map((edge) => edge.id)),
      },
    };
  }

  /** Stop every timer, for good: the board is no longer shown. */
  dispose(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  /** Start removing `nodes` and `edges`, unless they already are. */
  private start(nodes: BoardNode[], edges: BoardEdge[]): void {
    const fresh = <T extends { id: string }>(
      items: T[],
      lingering: Map<string, Lingering<T>>,
    ) => items.filter((item) => !lingering.has(item.id));
    const newNodes = fresh(nodes, this.nodes);
    const newEdges = fresh(edges, this.edges);
    if (newNodes.length === 0 && newEdges.length === 0) {
      return;
    }
    this.removals += 1;
    const removal = this.removals;
    for (const item of newNodes) {
      this.nodes.set(item.id, { item, removal });
    }
    for (const item of newEdges) {
      this.edges.set(item.id, { item, removal });
    }
    this.timers.set(
      removal,
      setTimeout(() => {
        this.timers.delete(removal);
        for (const lingering of [this.nodes, this.edges] as const) {
          for (const [id, entry] of lingering) {
            if (entry.removal === removal) {
              lingering.delete(id);
            }
          }
        }
        this.onExpire();
      }, REMOVAL_MS),
    );
  }
}

/**
 * `node`, which `previous` held, with what `next` still has around it: its lane
 * or its group when `next` has it, or else the innermost group that `next` has
 * of those `previous` had around it. That is where a live node goes when what
 * it is in is removed.
 */
function heldBy(next: Board, previous: Board, node: BoardNode): BoardNode {
  if (node.lane !== null && next.lanes.some((lane) => lane.id === node.lane)) {
    return node;
  }
  const groupAround = (items: readonly { id: string; group: string | null }[], id: string) =>
    items.find((item) => item.id === id)?.group ?? null;
  let group = node.lane === null ? node.group : groupAround(previous.lanes, node.lane);
  while (group !== null && !next.groups.some(({ id }) => id === group)) {
    group = groupAround(previous.groups, group);
  }
  return { ...node, lane: null, group };
}

/**
 * `next`'s items with the `lingering` ones merged back in: first everything
 * `shown` had that is still there or lingering, in `shown`'s order (the live
 * version of each), then what `next` added, in its order.
 */
function inOrder<T extends { id: string }>(
  shown: readonly T[],
  next: readonly T[],
  lingering: ReadonlyMap<string, Lingering<T>>,
): T[] {
  const live = new Map(next.map((item) => [item.id, item]));
  const merged: T[] = [];
  for (const item of shown) {
    const kept = live.get(item.id) ?? lingering.get(item.id)?.item;
    if (kept !== undefined) {
      merged.push(kept);
      live.delete(item.id);
    }
  }
  return [...merged, ...live.values()];
}
