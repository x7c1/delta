import { useCallback, type CSSProperties } from 'react';
import { useViewportStore } from '@xyflow/react';
import type { BoardLane } from '@delta/wire-gen';
import { Menu } from '@delta/ui-kit';
import { LanesIcon } from './BoardIcons';
import type { Rect } from './geometry';
import { placeMenu } from './placeMenu';

/** The id of the "No lane" item, kept apart from lane ids by its NUL. */
const NO_LANE_ID = '\u0000none';

/**
 * The lane button of the selected node's toolbar: a menu of the board's
 * `lanes`, in order, and "No lane", with the node's own checked. The panel
 * keeps within the pane and off the node (see `placeMenu`). Keys pressed in it
 * never act on the board. Rendered inside React Flow.
 */
export function LaneMenu({
  node,
  lanes,
  current,
  onChoose,
}: {
  /** The node's rectangle, in flow coordinates. */
  node: Rect;
  lanes: readonly BoardLane[];
  /** The node's lane, or `null` when it is in none. */
  current: string | null;
  onChoose: (lane: string | null) => void;
}) {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const placePanel = useCallback(
    (panel: HTMLElement, trigger: HTMLElement): CSSProperties => {
      const pane = trigger.closest('.react-flow')?.getBoundingClientRect() ?? new DOMRect();
      const subject = {
        x: pane.x + node.x * zoom + x,
        y: pane.y + node.y * zoom + y,
        width: node.width * zoom,
        height: node.height * zoom,
      };
      // Its height with nothing scrolled away, the border's two pixels included.
      const size = { width: panel.offsetWidth, height: panel.scrollHeight + 2 };
      const place = placeMenu(size, trigger.getBoundingClientRect(), subject, pane);
      return { ...place, right: 'auto', margin: 0, overflowY: 'auto' };
    },
    [node, x, y, zoom],
  );
  const item = (id: string | null, label: string) => ({
    id: id ?? NO_LANE_ID,
    label,
    checked: current === id,
    onSelect: () => onChoose(id),
  });
  return (
    <div
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('[role="menu"]') !== null) {
          event.stopPropagation();
        }
      }}
    >
      <Menu
        label="Lane"
        title="Lane"
        icon={<LanesIcon className="h-5 w-5" />}
        className="flex"
        triggerClassName="h-7 w-7 text-fg hover:bg-surface-elevated-hover"
        placePanel={placePanel}
        items={[...lanes.map((lane) => item(lane.id, lane.label)), item(null, 'No lane')]}
      />
    </div>
  );
}
