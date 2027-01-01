import { useLayoutEffect, useRef, useState } from 'react';

/**
 * How many lines of text a folded quote shows. A quote no taller than this
 * many lines is never folded: folding it would hide nothing. The clamp class
 * below (`line-clamp-3`) is written out for Tailwind to find, so change it
 * with this number.
 */
export const FOLDED_QUOTE_LINES = 3;

/**
 * The line height browsers use for `line-height: normal`, as a multiple of the
 * font size, for when the computed style gives no length.
 */
const NORMAL_LINE_HEIGHT = 1.2;

/** `el`'s line height in pixels, or `null` when it cannot be read. */
function lineHeightOf(el: HTMLElement): number | null {
  const style = getComputedStyle(el);
  const lineHeight = parseFloat(style.lineHeight);
  if (Number.isFinite(lineHeight) && lineHeight > 0) {
    return lineHeight;
  }
  const fontSize = parseFloat(style.fontSize);
  return Number.isFinite(fontSize) && fontSize > 0
    ? fontSize * NORMAL_LINE_HEIGHT
    : null;
}

/**
 * Whether `el`'s whole text, as laid out at its current width, is taller than
 * `lines` lines. `scrollHeight` is the full height even while the text is
 * clamped. The threshold sits half a line above `lines` so that rounding of
 * either height cannot fold a quote of exactly `lines` lines.
 */
function isTallerThanLines(el: HTMLElement, lines: number): boolean {
  const lineHeight = lineHeightOf(el);
  return lineHeight !== null && el.scrollHeight > lineHeight * (lines + 0.5);
}

export interface FoldableQuoteProps {
  /** The quoted passage, exactly as it was selected. */
  quote: string;
  /** Extra classes for the quote text (its colour and style). */
  className?: string;
  'data-testid'?: string;
}

/**
 * A quoted passage, line breaks kept. A quote taller than
 * {@link FOLDED_QUOTE_LINES} lines of text — many short lines, or one long line
 * that wraps — is shown clamped to its first lines, with a control that
 * unfolds it; unfolded, the same control folds it again. The height is
 * measured as laid out and again whenever the text's box is resized, so a
 * quote that fits once the pane is widened is no longer folded, and one that
 * stops fitting when it narrows is. Unfolding is remembered for this quote
 * only, so another quote shown in the same place starts folded.
 */
export function FoldableQuote({
  quote,
  className,
  'data-testid': testId,
}: FoldableQuoteProps) {
  const textRef = useRef<HTMLSpanElement>(null);
  const [tall, setTall] = useState(false);
  const [unfoldedQuote, setUnfoldedQuote] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = textRef.current;
    if (el === null) {
      return;
    }
    const measure = () => setTall(isTallerThanLines(el, FOLDED_QUOTE_LINES));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [quote]);

  const folded = tall && unfoldedQuote !== quote;
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5">
      <span
        ref={textRef}
        className={`whitespace-pre-wrap break-words ${folded ? 'line-clamp-3' : ''} ${className ?? ''}`}
        data-testid={testId}
        data-folded={folded ? 'true' : undefined}
      >
        “{quote}”
      </span>
      {tall && (
        <button
          type="button"
          className="text-caption text-fg-subtle underline hover:text-fg"
          aria-expanded={!folded}
          onClick={() => setUnfoldedQuote(folded ? quote : null)}
        >
          {folded ? 'Show all' : 'Show less'}
        </button>
      )}
    </span>
  );
}
