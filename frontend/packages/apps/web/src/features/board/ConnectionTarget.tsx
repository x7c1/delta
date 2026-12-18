import { useConnection, ViewportPortal } from '@xyflow/react';
import { connectTargetAt } from './connect';
import type { PlacedBoard } from './useBoardLayout';

/**
 * While a connection is dragged from a node's handle, the node a drop would
 * join (see `connectTargetAt`) outlined in the accent colour, on the drawing.
 * Nothing is drawn over a node a drop would not join: the node dragged from,
 * one already joined from it, a draft or one being removed. Rendered inside
 * React Flow.
 */
export function ConnectionTarget({ placed }: { placed: PlacedBoard }) {
  const target = useConnection((connection) =>
    connection.inProgress ? connectTargetAt(placed, connection.fromNode.id, connection.to) : null,
  );
  const rect = target === null ? undefined : placed.layout.nodes.get(target);
  if (target === null || rect === undefined) {
    return null;
  }
  return (
    <ViewportPortal>
      <div
        data-testid="board-connect-target"
        data-node={target}
        className="delta-board-connect-target"
        style={{
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.width,
          height: rect.height,
        }}
      />
    </ViewportPortal>
  );
}
