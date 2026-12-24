/**
 * The glyphs of what can be done with a reply's text: quote or thread a
 * selection, copy code, open a path. Drawn as `TimelineIcons` are, in the same stroke
 * weight and viewBox, and decorative like them: the button's own name says
 * what it does.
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

/** A pair of quotation marks, filled so that they weigh what the others do. */
export function QuoteIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className}>
      <path fill="currentColor" d="M4 6h6v6H4zM14 6h6v6h-6z" />
      <path d="M10 11c0 3.5-1.5 6-4.5 7M20 11c0 3.5-1.5 6-4.5 7" />
    </svg>
  );
}

/**
 * An arrow turning down and to the right: the `⤷` a thread has in the session
 * list and under the message it starts from. Not a speech bubble, which is a
 * board's comments.
 */
export function StartThreadIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className}>
      <path d="M4 4v5a4 4 0 0 0 4 4h12M15 8l5 5-5 5" />
    </svg>
  );
}

/** Two sheets, one behind the other. */
export function CopyIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
    </svg>
  );
}

/** An arrow leaving a frame: what it opens is outside Delta. */
export function OpenIcon({ className }: { className?: string }) {
  return (
    <svg {...STROKE} className={className}>
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  );
}
