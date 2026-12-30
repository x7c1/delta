import type { Rect } from './layout';

/** What an edge's lines name as their `clipPath` (see {@link LabelGaps}). */
export const LABEL_GAPS = 'url(#delta-board-label-gaps)';

/** How far beyond the drawing the lines may still be drawn, px. */
const BEYOND = 1000;

const boxPath = ({ x, y, width, height }: Rect) => `M${x} ${y}h${width}v${height}h${-width}z`;

/**
 * Where the edges' lines are not drawn: under every edge label. So a label
 * needs no background to be read on its line, and what it lies on shows
 * through it, also where that changes under it (across the border of a lane).
 * A label beside its line lies on no line, so there the line is drawn whole.
 * It takes no room, but is not `display: none`, which would undo the clip.
 */
export function LabelGaps({
  bounds,
  labels,
}: {
  bounds: Rect;
  /** Each label's box, by its edge's id. */
  labels: ReadonlyMap<string, Rect>;
}) {
  const drawing = {
    x: bounds.x - BEYOND,
    y: bounds.y - BEYOND,
    width: bounds.width + 2 * BEYOND,
    height: bounds.height + 2 * BEYOND,
  };
  return (
    // Not an icon, but a clip for the edges.
    // eslint-disable-next-line no-restricted-syntax
    <svg className="absolute" width="0" height="0" aria-hidden>
      <clipPath
        id="delta-board-label-gaps"
        data-testid="board-label-gaps"
        clipPathUnits="userSpaceOnUse"
      >
        <path clipRule="evenodd" d={[drawing, ...labels.values()].map(boxPath).join('')} />
      </clipPath>
    </svg>
  );
}
