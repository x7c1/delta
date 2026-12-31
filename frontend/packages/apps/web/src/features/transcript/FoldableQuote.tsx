import { useState } from 'react';

/**
 * How many lines a folded quote shows. A quote of at most this many lines is
 * never folded: folding it would hide nothing.
 */
export const FOLDED_QUOTE_LINES = 3;

/** The lines of `quote`, split at its line breaks. */
export function quoteLines(quote: string): string[] {
  return quote.split(/\r\n|\r|\n/);
}

export interface FoldableQuoteProps {
  /** The quoted passage, exactly as it was selected. */
  quote: string;
  /** Extra classes for the quote text (its colour and style). */
  className?: string;
  'data-testid'?: string;
}

/**
 * A quoted passage, line breaks kept. A quote longer than
 * {@link FOLDED_QUOTE_LINES} lines is shown folded to its first lines, with a
 * control that names its total number of lines and unfolds it; unfolded, the
 * same control folds it again. Unfolding is remembered for this quote only, so
 * another quote shown in the same place starts folded.
 */
export function FoldableQuote({
  quote,
  className,
  'data-testid': testId,
}: FoldableQuoteProps) {
  const [unfoldedQuote, setUnfoldedQuote] = useState<string | null>(null);
  const lines = quoteLines(quote);
  const foldable = lines.length > FOLDED_QUOTE_LINES;
  const folded = foldable && unfoldedQuote !== quote;
  const shown = folded
    ? `${lines.slice(0, FOLDED_QUOTE_LINES).join('\n')}…`
    : quote;
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span
        className={`whitespace-pre-wrap break-words ${className ?? ''}`}
        data-testid={testId}
        data-folded={folded ? 'true' : undefined}
      >
        “{shown}”
      </span>
      {foldable && (
        <button
          type="button"
          className="text-caption text-fg-subtle underline hover:text-fg"
          aria-expanded={!folded}
          onClick={() => setUnfoldedQuote(folded ? quote : null)}
        >
          {folded ? `Show all ${lines.length} lines` : 'Show fewer lines'}
        </button>
      )}
    </span>
  );
}
