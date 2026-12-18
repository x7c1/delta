import { useEffect, useRef, useState } from 'react';
import type { BoardChanges } from './changes';
import type { Point, Rect } from './layout';
import type { PlacedBoard } from './useBoardLayout';

/** A removed node, where it was and as it read. */
export interface GhostNode {
  id: string;
  rect: Rect;
  labelLines: string[];
  noteLines: string[];
}

/** A removed edge, along the route it had and with its label where it was. */
export interface GhostEdge {
  id: string;
  points: readonly Point[];
  label: string | null;
  /** Where the label's box was; `undefined` when the edge had no label. */
  labelBox: Rect | undefined;
}

/** What one change removed, drawn where it was in the previous layout. */
export interface GhostSet {
  nodes: GhostNode[];
  edges: GhostEdge[];
}

/** A change's ghosts to put on screen (see {@link pendingGhosts}). */
export interface PendingGhosts {
  /** Unique to this change, for the page's life. */
  id: number;
  ghosts: GhostSet;
  /** How long they stay on screen, ms. */
  ms: number;
}

let lastId = 0;

/** A change's ghosts, `ghosts`, to put on screen for `ms`. */
export function pendingGhosts(ghosts: GhostSet, ms: number): PendingGhosts {
  lastId += 1;
  return { id: lastId, ghosts, ms };
}

/**
 * The ghosts of what `removed` names, from `previous`, the layout the reader
 * saw before the change. A node or edge `previous` did not place has none.
 */
export function ghostsOf(previous: PlacedBoard, removed: BoardChanges): GhostSet {
  const nodes = previous.board.nodes.flatMap((node): GhostNode[] => {
    const rect = previous.layout.nodes.get(node.id);
    const measured = previous.measured.get(node.id);
    if (!removed.nodes.has(node.id) || rect === undefined || measured === undefined) {
      return [];
    }
    return [
      {
        id: node.id,
        rect,
        labelLines: measured.labelLines,
        noteLines: measured.noteLines,
      },
    ];
  });
  const edges = previous.board.edges.flatMap((edge): GhostEdge[] => {
    const points = previous.layout.edges.get(edge.id);
    if (!removed.edges.has(edge.id) || points === undefined || points.length < 2) {
      return [];
    }
    return [
      {
        id: edge.id,
        points,
        label: edge.label,
        labelBox: previous.labels.get(edge.id),
      },
    ];
  });
  return { nodes, edges };
}

/**
 * The changes whose ghosts are on screen now. Each `pending` puts its ghosts
 * on screen at once, for its `ms`; a later one leaves the earlier ones to run
 * out on their own time.
 */
export function useGhosts(pending: PendingGhosts | null): readonly PendingGhosts[] {
  const [shown, setShown] = useState<readonly PendingGhosts[]>([]);
  // The timer of every change whose ghosts are on screen, so unmounting can
  // clear them all.
  const timers = useRef(new Map<PendingGhosts, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const all = timers.current;
    if (
      pending === null ||
      all.has(pending) ||
      (pending.ghosts.nodes.length === 0 && pending.ghosts.edges.length === 0)
    ) {
      return;
    }
    setShown((current) => [...current, pending]);
    all.set(
      pending,
      setTimeout(() => {
        all.delete(pending);
        setShown((current) => current.filter((other) => other !== pending));
      }, pending.ms),
    );
  }, [pending]);

  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const timer of all.values()) {
        clearTimeout(timer);
      }
      all.clear();
    };
  }, []);

  return shown;
}
