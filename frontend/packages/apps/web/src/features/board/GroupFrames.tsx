import { ViewportPortal } from '@xyflow/react';
import type { BoardGroup } from '@delta/wire-gen';
import { lineStyle } from './drawing';
import type { Rect } from './geometry';
import { LANE_FONT } from './measure';
import type { PlacedBoard } from './useBoardLayout';

/**
 * The groups of `placed`, each a dashed frame around what it holds, with its
 * name at the top. The frames are behind the bands of lanes, the edges and the
 * nodes, an inner frame in front of the one around it. The names are in front
 * of the edges: where an edge runs through one all the same (see `placeName`),
 * the name covers it with the frame's colour. A name longer than the limit (see
 * `measureName`) is cut short with an ellipsis.
 *
 * Neither a frame nor its name takes the pointer, so what the pointer does on
 * one, it does on the drawing's empty space. Assistive technology is told of
 * each group by its name. While nodes glide to a new layout, the frames move
 * with them (see board.css). Rendered inside React Flow.
 */
export function GroupFrames({ placed }: { placed: PlacedBoard }) {
  const drawn = outerFirst(placed.board.groups).flatMap((group) => {
    const at = placed.layout.groups.get(group.id);
    return at === undefined ? [] : [{ ...group, ...at }];
  });
  return (
    <ViewportPortal>
      {drawn.map(({ id, label, frame }) => (
        <div
          key={`frame:${id}`}
          role="group"
          aria-label={label}
          data-testid="board-group"
          className="delta-board-group"
          style={{ ...placeOf(frame), height: frame.height, pointerEvents: 'none' }}
        />
      ))}
      {drawn.map(({ id, label, name }) => (
        <div
          key={`name:${id}`}
          aria-hidden
          data-testid="board-group-name"
          className="delta-board-group-name truncate text-fg-muted"
          style={{ ...placeOf(name), ...lineStyle(LANE_FONT), pointerEvents: 'none' }}
        >
          {label}
        </div>
      ))}
    </ViewportPortal>
  );
}

function placeOf({ x, y, width }: Rect) {
  return { transform: `translate(${x}px, ${y}px)`, width };
}

/** `groups` with each after the one it is in, and otherwise in their order. */
function outerFirst(groups: readonly BoardGroup[]): BoardGroup[] {
  const inside = new Map<string | null, BoardGroup[]>();
  for (const group of groups) {
    inside.set(group.group, [...(inside.get(group.group) ?? []), group]);
  }
  const ordered = [...(inside.get(null) ?? [])];
  // `ordered` grows while it is walked, until every group is in it.
  for (const { id } of ordered) {
    ordered.push(...(inside.get(id) ?? []));
  }
  return ordered;
}
