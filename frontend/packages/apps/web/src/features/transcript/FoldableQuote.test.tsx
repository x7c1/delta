/**
 * How a quote folds: by the height its text is laid out at, not by its count
 * of line breaks, and again whenever its width changes. The layout is
 * simulated (FoldableQuote.testkit.ts): 50 characters to a line at the default
 * width of 400 pixels.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FoldableQuote } from './FoldableQuote';
import { installQuoteLayout, type QuoteLayout } from './FoldableQuote.testkit';

const TEST_ID = 'quote-text';

let layout: QuoteLayout;

beforeEach(() => {
  layout = installQuoteLayout([TEST_ID]);
});
afterEach(() => layout.restore());

function renderQuote(quote: string) {
  return render(<FoldableQuote quote={quote} data-testid={TEST_ID} />);
}

function text() {
  return screen.getByTestId(TEST_ID);
}

describe('FoldableQuote', () => {
  it('shows a short quote whole, with no toggle', () => {
    renderQuote('a short passage');
    expect(text()).not.toHaveAttribute('data-folded');
    expect(text()).not.toHaveClass('line-clamp-3');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows a quote of exactly three lines whole', () => {
    renderQuote(['one', 'two', 'three'].join('\n'));
    expect(text()).not.toHaveAttribute('data-folded');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('folds a quote of many short lines', () => {
    renderQuote(['one', 'two', 'three', 'four', 'five', 'six'].join('\n'));
    expect(text()).toHaveAttribute('data-folded', 'true');
    expect(text()).toHaveClass('line-clamp-3');
    expect(screen.getByRole('button', { name: 'Show all' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('folds a single line with no line break that wraps past three lines', () => {
    const quote = 'word '.repeat(40).trim();
    expect(quote).not.toContain('\n');
    renderQuote(quote);
    expect(text()).toHaveAttribute('data-folded', 'true');
    expect(text()).toHaveClass('line-clamp-3');
    // The whole quote stays in the text: folding only clamps what shows.
    expect(text().textContent).toBe(`“${quote}”`);
    expect(screen.getByRole('button', { name: 'Show all' })).toBeInTheDocument();
  });

  it('unfolds and folds again from the toggle, without naming a line count', () => {
    renderQuote('word '.repeat(40).trim());

    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(text()).not.toHaveAttribute('data-folded');
    expect(text()).not.toHaveClass('line-clamp-3');
    const fold = screen.getByRole('button', { name: 'Show less' });
    expect(fold).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(fold);
    expect(text()).toHaveAttribute('data-folded', 'true');
    expect(screen.getByRole('button', { name: 'Show all' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('starts another quote shown in the same place folded', () => {
    const { rerender } = renderQuote('word '.repeat(40).trim());
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));

    rerender(
      <FoldableQuote quote={'other '.repeat(40).trim()} data-testid={TEST_ID} />,
    );
    expect(text()).toHaveAttribute('data-folded', 'true');
  });

  // 130 characters: three lines at 400 pixels, six at 200.
  const WIDTH_SENSITIVE = 'x'.repeat(130);

  it('folds a quote that stops fitting when the pane narrows', () => {
    renderQuote(WIDTH_SENSITIVE);
    expect(text()).not.toHaveAttribute('data-folded');
    expect(screen.queryByRole('button')).toBeNull();

    layout.setWidth(200);
    expect(text()).toHaveAttribute('data-folded', 'true');
    expect(screen.getByRole('button', { name: 'Show all' })).toBeInTheDocument();
  });

  it('unfolds a quote that fits once the pane widens', () => {
    layout.setWidth(200);
    renderQuote(WIDTH_SENSITIVE);
    expect(text()).toHaveAttribute('data-folded', 'true');

    layout.setWidth(400);
    expect(text()).not.toHaveAttribute('data-folded');
    expect(text()).not.toHaveClass('line-clamp-3');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('drops the toggle of an unfolded quote that fits once the pane widens', () => {
    layout.setWidth(200);
    renderQuote(WIDTH_SENSITIVE);
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));

    layout.setWidth(400);
    expect(screen.queryByRole('button')).toBeNull();
    expect(text()).not.toHaveAttribute('data-folded');
  });
});
