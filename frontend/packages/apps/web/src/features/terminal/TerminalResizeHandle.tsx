import { useNavStore } from '../../store/navStore';
import { ColumnResizeHandle } from '../workspace/ColumnResizeHandle';

/**
 * The drag handle on the left edge of the terminal column (large screens
 * only), the rightmost column of the workspace. Dragging sets `terminalWidth`
 * in the nav store, which clamps it to the allowed range.
 *
 * Shared by both kinds of window that column holds — the terminal and the
 * comms log — since they are one column the user sizes once, and at most one
 * of them is ever shown. Its accessible name stays "Resize terminal": that is
 * the control users know it as, and the store field it drives is likewise
 * named for the terminal. The board, which sits to its left, has its own
 * column and handle (`BoardResizeHandle`).
 */
export function TerminalResizeHandle() {
  const setTerminalWidth = useNavStore((state) => state.setTerminalWidth);
  return <ColumnResizeHandle label="Resize terminal" onResize={setTerminalWidth} />;
}
