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
 * A square speech bubble with two lines of text: the threads of a node or an
 * edge. The same glyph is on the comment badge, the toolbars' thread button
 * and the comment drawer's heading, so all three read as the threads. Its
 * bubble is marked (`data-part="bubble"`) so the badge can fill it (see
 * `.delta-board-thread-icon` in board.css).
 */
export function ThreadIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className} data-icon="thread">
      <path
        data-part="bubble"
        d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-4 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"
      />
      <path d="M8 9h8M8 13h5" />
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
 * A rounded square with a small plus over it: add a node joined to nothing.
 * Not a plain plus, which reads as zoom in beside the zoom controls.
 */
export function AddNodeIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className} data-icon="add-node">
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}

/** A check: the agent was told of a comment (see `CommentView`). */
export function CheckIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className} data-icon="check">
      <path d="M5 12l5 5L19 7" />
    </svg>
  );
}

/** A clock: a comment awaits the agent's reply (see `CommentView`). */
export function ClockIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className} data-icon="clock">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/**
 * A pencil: write the selected node's note. Not a sheet or a sticky note,
 * which read as pasting something over the node rather than writing in it.
 */
export function PencilIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className} data-icon="pencil">
      <path d="M4 20l1-4L16 5l3 3L8 19l-4 1z" />
      <path d="M14 7l3 3" />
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
