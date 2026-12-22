import { useCallback, type PointerEvent as ReactPointerEvent } from 'react';

export interface ResizeHandleProps {
  /** The separator's accessible name, e.g. "Resize terminal". */
  label: string;
  /**
   * The edge of its parent the handle lies on: the left one sizes a column's
   * width, the top one a drawer's height.
   */
  edge: 'left' | 'top';
  /**
   * Called on every pointer move of a drag with the size the pointer asks
   * for: the distance from the pointer to the parent's opposite edge. The
   * receiver clamps it.
   */
  onResize: (size: number) => void;
  /** Called on a double-click, for giving up the size the user set. */
  onReset?: () => void;
}

/** The hit area over each edge, and the hairline centred in it. */
const LOOK = {
  left: {
    area: 'inset-y-0 left-0 w-1.5 -translate-x-1/2 cursor-col-resize',
    line: 'mx-auto w-px bg-border-default',
  },
  // Its parent draws the border it lies on; the line shows under the pointer.
  top: {
    area: 'inset-x-0 top-0 h-2 -translate-y-1/2 cursor-row-resize flex-col',
    line: 'my-auto h-0.5 bg-transparent',
  },
} as const;

/**
 * A thin draggable divider on one edge of something the user sizes. Render it
 * as a child of that, which must be positioned: the handle overlays its edge.
 *
 * The new size is the distance from the pointer to the opposite edge, read
 * once when the drag starts. That edge stays put while the dragged one moves:
 * for a column, the viewport's edge or the left edge of the next column (whose
 * width the drag does not touch); for a drawer, the bottom of its pane.
 */
export function ResizeHandle({ label, edge, onResize, onReset }: ResizeHandleProps) {
  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      // Only react to the primary button / touch.
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      const handle = event.currentTarget;
      const sized = handle.parentElement;
      if (sized === null) {
        return;
      }
      const { right, bottom } = sized.getBoundingClientRect();
      handle.setPointerCapture(event.pointerId);
      // Suppress text selection across the whole document while dragging.
      document.body.classList.add('select-none');

      const onPointerMove = (moveEvent: PointerEvent) => {
        onResize(edge === 'left' ? right - moveEvent.clientX : bottom - moveEvent.clientY);
      };
      const onPointerUp = (upEvent: PointerEvent) => {
        handle.releasePointerCapture(upEvent.pointerId);
        document.body.classList.remove('select-none');
        handle.removeEventListener('pointermove', onPointerMove);
        handle.removeEventListener('pointerup', onPointerUp);
        handle.removeEventListener('pointercancel', onPointerUp);
      };

      handle.addEventListener('pointermove', onPointerMove);
      handle.addEventListener('pointerup', onPointerUp);
      handle.addEventListener('pointercancel', onPointerUp);
    },
    [edge, onResize],
  );

  return (
    <div
      role="separator"
      aria-orientation={edge === 'left' ? 'vertical' : 'horizontal'}
      aria-label={label}
      onPointerDown={onPointerDown}
      onDoubleClick={onReset}
      className={`group absolute z-30 flex touch-none items-stretch ${LOOK[edge].area}`}
    >
      <div className={`${LOOK[edge].line} transition-colors group-hover:bg-border-strong`} />
    </div>
  );
}
