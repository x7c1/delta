import { ControlButton, Controls, useReactFlow, useViewportStore } from '@xyflow/react';
import { PlusIcon } from '@delta/ui-kit';
import { FitIcon, MinusIcon } from './BoardIcons';
import { FIT_VIEW } from './fitView';

/** The size of the controls' icons. */
const ICON_SIZE = 20;

/**
 * The drawing's zoom and fit buttons, at its bottom left. They are React
 * Flow's `Controls` with buttons of our own, whose icons are the app's rather
 * than React Flow's filled ones, and which look like the editing tools'
 * (see `DrawingTools`). Rendered inside React Flow, whose zoom goes
 * from `minZoom` to `maxZoom`.
 */
export function ZoomControls({ minZoom, maxZoom }: { minZoom: number; maxZoom: number }) {
  const flow = useReactFlow();
  const zoom = useViewportStore((state) => state.transform[2]);
  const buttons = [
    {
      label: 'Zoom In',
      icon: <PlusIcon size={ICON_SIZE} />,
      disabled: zoom >= maxZoom,
      onClick: () => void flow.zoomIn(),
    },
    {
      label: 'Zoom Out',
      icon: <MinusIcon size={ICON_SIZE} />,
      disabled: zoom <= minZoom,
      onClick: () => void flow.zoomOut(),
    },
    {
      label: 'Fit View',
      icon: <FitIcon size={ICON_SIZE} />,
      disabled: false,
      onClick: () => void flow.fitView(FIT_VIEW),
    },
  ];
  return (
    <Controls
      className="delta-board-zoom"
      showZoom={false}
      showFitView={false}
      showInteractive={false}
    >
      {buttons.map(({ label, icon, disabled, onClick }) => (
        <ControlButton
          key={label}
          className="delta-board-tool"
          aria-label={label}
          title={label}
          disabled={disabled}
          onClick={onClick}
        >
          {icon}
        </ControlButton>
      ))}
    </Controls>
  );
}
