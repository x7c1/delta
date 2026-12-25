import { ViewportPortal } from '@xyflow/react';
import { lineStyle } from './drawing';
import { LANE_HEADER } from './laneGrid';
import { LANE_FONT } from './measure';
import type { PlacedBoard } from './useBoardLayout';

/**
 * The lanes of `placed`, each a quiet band behind the edges and nodes with its
 * name at the top, over the column its nodes stand in. The column is as wide as
 * the name, up to a limit (see `measureLaneName`); a longer name is cut short
 * with an ellipsis.
 *
 * A band takes no pointer, so what the pointer does on one, it does on the
 * drawing's empty space. Assistive technology is told of each lane by its
 * name. While nodes glide to a new layout, the bands move with them (see
 * board.css). Rendered inside React Flow.
 */
export function LaneBands({ placed }: { placed: PlacedBoard }) {
  return (
    <ViewportPortal>
      {placed.board.lanes.map((lane) => {
        const rect = placed.layout.lanes.get(lane.id);
        return (
          rect !== undefined && (
            <div
              key={lane.id}
              role="group"
              aria-label={lane.label}
              data-testid="board-lane"
              className="delta-board-lane"
              style={{
                transform: `translate(${rect.x}px, ${rect.y}px)`,
                width: rect.width,
                height: rect.height,
                pointerEvents: 'none',
              }}
            >
              <div
                aria-hidden
                className="delta-board-lane-name absolute truncate text-center text-fg-muted"
                style={{
                  ...lineStyle(LANE_FONT),
                  left: rect.column.x - rect.x,
                  width: rect.column.width,
                  top: (LANE_HEADER - LANE_FONT.lineHeight) / 2,
                }}
              >
                {lane.label}
              </div>
            </div>
          )
        );
      })}
    </ViewportPortal>
  );
}
