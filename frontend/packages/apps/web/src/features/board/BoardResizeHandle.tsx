import { useNavStore } from '../../store/navStore';
import { ColumnResizeHandle } from '../workspace/ColumnResizeHandle';

/**
 * The drag handle on the left edge of the board column (large screens only).
 * Dragging sets `boardWidth` in the nav store from the pointer's distance to
 * the column's right edge — the terminal column's left edge while that is
 * shown, so the terminal keeps the width the user gave it.
 *
 * A module of its own, apart from `BoardPane`, so the workspace can render it
 * without pulling in the lazily loaded board and React Flow behind it.
 */
export function BoardResizeHandle() {
  const setBoardWidth = useNavStore((state) => state.setBoardWidth);
  return <ColumnResizeHandle label="Resize board" onResize={setBoardWidth} />;
}
