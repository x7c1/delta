import { ViewportPortal } from '@xyflow/react';
import { lineStyle, routeShape } from './drawing';
import type { PendingGhosts } from './ghosts';
import {
  EDGE_LABEL_PADDING_X,
  LABEL_FONT,
  NODE_BORDER,
  NODE_PADDING_X,
  NODE_PADDING_Y,
  NOTE_FONT,
  NOTE_GAP,
} from './measure';

/** How long a ghost takes to fade out at the end of its time, ms. */
export const GHOST_FADE_MS = 1_000;

/**
 * One change's ghosts: each removed node at its old rectangle and each
 * removed edge along its old route, with its label where it was, in the
 * removal look (see board.css). They fade out over the last
 * {@link GHOST_FADE_MS} of their time; with reduced motion they do not fade.
 */
function GhostBatchView({ batch }: { batch: PendingGhosts }) {
  const { nodes, edges } = batch.ghosts;
  return (
    <div
      data-testid="board-ghost"
      aria-hidden="true"
      className="delta-board-ghost"
      style={{
        animationDelay: `${Math.max(batch.ms - GHOST_FADE_MS, 0)}ms`,
        animationDuration: `${GHOST_FADE_MS}ms`,
      }}
    >
      <svg className="delta-board-ghost-routes">
        {edges.map((edge) => {
          const { path, arrow } = routeShape(edge.points);
          return (
            <g key={edge.id} data-ghost-edge={edge.id}>
              <path d={path} className="delta-board-ghost-edge" />
              <path d={arrow} className="delta-board-ghost-arrow" />
            </g>
          );
        })}
      </svg>
      {nodes.map((node) => (
        <div
          key={node.id}
          data-ghost-node={node.id}
          className="delta-board-ghost-node absolute box-border rounded-md"
          style={{
            left: node.rect.x,
            top: node.rect.y,
            width: node.rect.width,
            height: node.rect.height,
            borderWidth: NODE_BORDER,
            padding: `${NODE_PADDING_Y}px ${NODE_PADDING_X}px`,
          }}
        >
          {node.labelLines.map((line, index) => (
            <div key={index} className="whitespace-pre" style={lineStyle(LABEL_FONT)}>
              {line}
            </div>
          ))}
          {node.noteLines.length > 0 && (
            <div style={{ marginTop: NOTE_GAP }}>
              {node.noteLines.map((line, index) => (
                <div key={index} className="whitespace-pre" style={lineStyle(NOTE_FONT)}>
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      {edges.map(
        (edge) =>
          edge.label !== null &&
          edge.labelBox !== undefined && (
            <div
              key={edge.id}
              data-ghost-edge-label={edge.id}
              className="delta-board-ghost-edge-label absolute box-border whitespace-pre rounded-sm"
              style={{
                ...lineStyle(NOTE_FONT),
                left: edge.labelBox.x,
                top: edge.labelBox.y,
                width: edge.labelBox.width,
                height: edge.labelBox.height,
                padding: `0 ${EDGE_LABEL_PADDING_X}px`,
              }}
            >
              {edge.label}
            </div>
          ),
      )}
    </div>
  );
}

/**
 * What recent changes removed, drawn for a moment where it was, in the flow's
 * coordinates but outside its nodes and edges: the ghosts are not hoverable,
 * not in the fitted bounds, and hidden from assistive technology.
 */
export function BoardGhosts({ batches }: { batches: readonly PendingGhosts[] }) {
  if (batches.length === 0) {
    return null;
  }
  return (
    <ViewportPortal>
      {batches.map((batch) => (
        <GhostBatchView key={batch.id} batch={batch} />
      ))}
    </ViewportPortal>
  );
}
