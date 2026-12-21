import type { ReactNode } from 'react';
import { Panel } from '@xyflow/react';

/** One editing tool of the drawing: an icon, named by `label`. */
export interface DrawingTool {
  /** Tells the tool apart from the others: its React key and `data-tool`. */
  id: string;
  /** Its accessible name and tooltip. */
  label: string;
  icon: ReactNode;
  onClick: () => void;
}

/**
 * The drawing's editing tools, a column of icon buttons floating at its top
 * left, apart from React Flow's `Controls` (zoom and fit, at the bottom left).
 * Its size, stacking and pointer handling are in board.css.
 */
export function DrawingTools({ tools }: { tools: DrawingTool[] }) {
  return (
    <Panel
      position="top-left"
      className="delta-board-tools"
      data-testid="board-tools"
      role="toolbar"
      aria-label="Drawing tools"
      aria-orientation="vertical"
    >
      {tools.map((tool) => (
        <button
          key={tool.id}
          type="button"
          data-tool={tool.id}
          onClick={tool.onClick}
          aria-label={tool.label}
          title={tool.label}
          className="react-flow__controls-button delta-board-tool"
        >
          {tool.icon}
        </button>
      ))}
    </Panel>
  );
}
