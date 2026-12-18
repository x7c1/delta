import { useEffect, useRef, useState } from 'react';
import { NO_CHANGES, isEmpty, type BoardChanges } from './changes';

/**
 * How long a node or edge stays marked after a change, ms; then the mark
 * fades (see board.css).
 */
export const MARK_MS = 3_000;

/** A change to mark: what it touched, and how long to wait before marking. */
export interface PendingMark {
  changes: BoardChanges;
  /** Until the nodes have reached their new places, ms. */
  delayMs: number;
}

/**
 * The nodes and edges marked as changed now. Each `pending` (a new object per
 * change) marks what it touched once its delay has passed, for
 * {@link MARK_MS}. A later change restarts the time of what it touches and
 * leaves the rest of the marks to run out on their own.
 */
export function useChangeMarks(pending: PendingMark | null): BoardChanges {
  const [marked, setMarked] = useState<BoardChanges>(NO_CHANGES);
  // Every timer still to fire, by what it is for, so a later change can
  // restart one and unmounting can clear them all.
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const starts = useRef(0);

  useEffect(() => {
    if (pending === null || isEmpty(pending.changes)) {
      return;
    }
    const all = timers.current;
    const later = (key: string, ms: number, run: () => void) => {
      clearTimeout(all.get(key));
      all.set(
        key,
        setTimeout(() => {
          all.delete(key);
          run();
        }, ms),
      );
    };
    const { changes, delayMs } = pending;
    // Not cancelled by the next change: a change that comes while this one's
    // nodes are still moving keeps this one's marks.
    starts.current += 1;
    later(`start\u0000${starts.current}`, delayMs, () => {
      setMarked((current) => ({
        nodes: new Set([...current.nodes, ...changes.nodes]),
        edges: new Set([...current.edges, ...changes.edges]),
      }));
      const unmark = (kind: keyof BoardChanges, id: string) =>
        setMarked((current) => {
          const rest = new Set(current[kind]);
          rest.delete(id);
          return { ...current, [kind]: rest };
        });
      for (const kind of ['nodes', 'edges'] as const) {
        for (const id of changes[kind]) {
          later(`${kind}\u0000${id}`, MARK_MS, () => unmark(kind, id));
        }
      }
    });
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

  return marked;
}
