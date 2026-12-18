import { useCallback, type PointerEvent as ReactPointerEvent } from 'react';

export interface ColumnResizeHandleProps {
  /** The separator's accessible name, e.g. "Resize terminal". */
  label: string;
  /**
   * Called on every pointer move of a drag with the width the pointer asks
   * for: the distance from the pointer to the column's right edge. The
   * receiver clamps it.
   */
  onResize: (width: number) => void;
}

/**
 * A thin draggable divider on the left edge of a column the user sizes (large
 * screens only). Render it as a child of the column, which must be positioned:
 * the handle overlays the column's left edge.
 *
 * The new width is the distance from the pointer to the column's right edge,
 * read once when the drag starts. That edge stays put while the column's own
 * left edge moves — the viewport's edge for the rightmost column, the left
 * edge of the next column (whose width the drag does not touch) otherwise.
 */
export function ColumnResizeHandle({ label, onResize }: ColumnResizeHandleProps) {
  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      // Only react to the primary button / touch.
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      const handle = event.currentTarget;
      const column = handle.parentElement;
      if (column === null) {
        return;
      }
      const columnRight = column.getBoundingClientRect().right;
      handle.setPointerCapture(event.pointerId);
      // Suppress text selection across the whole document while dragging.
      document.body.classList.add('select-none');

      const onPointerMove = (moveEvent: PointerEvent) => {
        onResize(columnRight - moveEvent.clientX);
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
    [onResize],
  );

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      onPointerDown={onPointerDown}
      className="absolute inset-y-0 left-0 z-30 flex w-1.5 -translate-x-1/2 cursor-col-resize touch-none items-stretch"
    >
      {/* Visible hairline centered in the wider hit area. */}
      <div className="mx-auto w-px bg-border-default transition-colors hover:bg-border-strong" />
    </div>
  );
}
