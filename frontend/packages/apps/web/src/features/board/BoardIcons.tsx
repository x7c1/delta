/**
 * The glyphs of the board's badges and toolbars, drawn as inline SVG in the
 * stroke weight and viewBox of the transcript's icons (`TimelineIcons`). Each
 * is decorative — `aria-hidden` — so the button or heading it sits in keeps
 * its own accessible name.
 */

const STROKE = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/**
 * A speech bubble with two lines of text: the threads of a node or an edge.
 * The same glyph is on the comment badge, the toolbars' thread button and the
 * comment drawer's heading, so all three read as the threads.
 */
export function ThreadIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className} data-icon="thread">
      <path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z" />
      <path d="M8 10h8M8 14h5" />
    </svg>
  );
}

/** A plus: add a node after the selected one. */
export function PlusIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className} data-icon="plus">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/**
 * A cross: remove the selected node or edge. Not a trash can, since nothing
 * is kept to be taken out later.
 */
export function CrossIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className} data-icon="cross">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
