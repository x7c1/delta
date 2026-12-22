import type { ButtonHTMLAttributes } from 'react';

/** Paper-plane glyph. Decorative: the button's label names it. */
function SendIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  );
}

/**
 * The round send button in the bottom-right corner of an input card: the
 * composer's, and the board's comment input's. It goes in a `relative` box
 * around the textarea, inside a card padded `px-3 py-2`.
 */
export function SendButton(
  props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> & {
    'aria-label': string;
  },
) {
  return (
    <button
      {...props}
      // Anchored to the card's bottom-right corner with an equal visual gap
      // to the card's right and bottom borders. The enclosing card pads `px-3`
      // (12px) but only `py-2` (8px), so the button sits `right-0` (12px right
      // gap = the card's horizontal padding) and `bottom-1` (4px above the
      // textarea + the card's 8px bottom padding = a matching 12px bottom
      // gap). Staying pinned to the bottom keeps it in the corner as a textarea
      // auto-grows.
      className="absolute bottom-1 right-0 inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-strong bg-transparent text-accent shadow-md transition-all hover:bg-surface-sunken hover:text-accent-hover hover:shadow-lg disabled:cursor-not-allowed disabled:text-fg-subtle disabled:shadow-md"
    >
      {/* The paper-plane's visual weight sits top-right, so nudge the glyph a
          hair toward the bottom-left to center it within the round button. */}
      <SendIcon className="h-4 w-4 -translate-x-px translate-y-px" />
    </button>
  );
}
