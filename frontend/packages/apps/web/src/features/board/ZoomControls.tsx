import { ControlButton, Controls, useReactFlow, useViewportStore } from '@xyflow/react';
import { PlusIcon } from '@delta/ui-kit';
import { FitIcon, MinusIcon } from './BoardIcons';
import { FIT_VIEW } from './fitView';
import { useTrackMove } from './viewMotion';
import { stepZoom } from './zoomSteps';

/** The size of the controls' icons. */
const ICON_SIZE = 20;

/**
 * The drawing's zoom and fit buttons, at its bottom left. They are React
 * Flow's `Controls` with buttons of our own, whose icons are the app's rather
 * than React Flow's filled ones, and which look like the editing tools'
 * (see `DrawingTools`). Rendered inside React Flow, whose zoom goes
 * from `minZoom` to `maxZoom`.
 *
 * Zoom in and zoom out go to the next round zoom (see `stepZoom`). Between
 * them is the zoom as it is now, in per cent but without the sign, which leaves
 * room for digits of the size of the text around the board: a click on it brings the drawing to its own size, about the middle of the view.
 */
export function ZoomControls({ minZoom, maxZoom }: { minZoom: number; maxZoom: number }) {
  const flow = useReactFlow();
  const trackMove = useTrackMove();
  const zoom = useViewportStore((state) => state.transform[2]);
  const percent = Math.round(zoom * 100);
  const buttons = [
    {
      id: 'zoom-in',
      label: 'Zoom In',
      icon: <PlusIcon size={ICON_SIZE} />,
      disabled: zoom >= maxZoom,
      onClick: () => void trackMove(flow.zoomTo(Math.min(maxZoom, stepZoom(zoom, 'in')))),
    },
    {
      id: 'zoom-to-100',
      label: 'Zoom to 100%',
      // The text it shows is part of its name.
      name: `${percent}%, zoom to 100%`,
      icon: <span className="delta-board-zoom-percent">{percent}</span>,
      disabled: false,
      onClick: () => void trackMove(flow.zoomTo(1)),
    },
    {
      id: 'zoom-out',
      label: 'Zoom Out',
      icon: <MinusIcon size={ICON_SIZE} />,
      disabled: zoom <= minZoom,
      onClick: () => void trackMove(flow.zoomTo(Math.max(minZoom, stepZoom(zoom, 'out')))),
    },
    {
      id: 'fit-view',
      label: 'Fit View',
      icon: <FitIcon size={ICON_SIZE} />,
      disabled: false,
      onClick: () => void trackMove(flow.fitView(FIT_VIEW)),
    },
  ];
  return (
    <Controls
      className="delta-board-zoom"
      showZoom={false}
      showFitView={false}
      showInteractive={false}
    >
      {buttons.map(({ id, label, name = label, icon, disabled, onClick }) => (
        <ControlButton
          key={id}
          className="delta-board-tool"
          aria-label={name}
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
