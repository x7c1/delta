import { describe, expect, it } from 'vitest';
import { insertQuote, toQuoteBlock } from './insertQuote';

/**
 * Where the transcript selection toolbar's "Quote" puts the quote block: never
 * over the draft and never in the middle of a line, but at the start of the
 * line after the caret's.
 */
describe('insertQuote', () => {
  it('puts the quote at the start of an empty draft', () => {
    expect(insertQuote('', 0, 'quoted')).toEqual({
      next: '> quoted\n',
      caret: 9,
    });
  });

  it('puts the quote at the start of the next line when the caret is mid-line', () => {
    const draft = 'first line\nsecond line';
    // The caret sits inside "first line".
    const { next, caret } = insertQuote(draft, 3, 'quoted');

    expect(next).toBe('first line\n> quoted\nsecond line');
    expect(caret).toBe('first line\n> quoted\n'.length);
    // Nothing of the draft is lost or reordered.
    expect(next.replace('> quoted\n', '')).toBe(draft);
  });

  it('appends a newline before the quote when the caret is on the last line', () => {
    const { next, caret } = insertQuote('one\ntwo', 5, 'quoted');

    expect(next).toBe('one\ntwo\n> quoted\n');
    expect(caret).toBe(next.length);
  });

  it('prefixes every line of a multi-line selection', () => {
    const { next } = insertQuote('', null, 'alpha\nbeta\n\ngamma');

    expect(next).toBe('> alpha\n> beta\n> \n> gamma\n');
  });

  it('normalizes CRLF line endings inside the quote', () => {
    expect(toQuoteBlock('a\r\nb')).toBe('> a\n> b\n');
  });

  it('falls back to the end of the draft when the caret is unknown', () => {
    // With a known caret at 0 this would land after "head"; unknown means end.
    const { next, caret } = insertQuote('head\ntail', null, 'quoted');

    expect(next).toBe('head\ntail\n> quoted\n');
    expect(caret).toBe(next.length);
  });

  it('clamps a caret left over from a longer draft', () => {
    expect(insertQuote('short', 99, 'q')).toEqual({
      next: 'short\n> q\n',
      caret: 10,
    });
  });
});
