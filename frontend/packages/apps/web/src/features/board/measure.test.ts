import { describe, expect, it } from 'vitest';
import {
  MAX_TEXT_WIDTH,
  measureName,
  measureNode,
  LABEL_FONT,
  NOTE_FONT,
  wrapNote,
  wrapText,
  type TextMeasurer,
} from './measure';

/** Every character is 10 px wide. */
const measure: TextMeasurer = (text) => text.length * 10;

/** How many characters fit on a line with {@link measure}. */
const PER_LINE = MAX_TEXT_WIDTH / 10;

/** Wrap a label with {@link measure}. */
function wrap(text: string, measurer: TextMeasurer = measure): string[] {
  return wrapText(text, LABEL_FONT, measurer);
}

describe('wrapText', () => {
  it('breaks Japanese text between characters, filling each line', () => {
    const text = `Delta は${'日本語の文字列を折り返す'.repeat(3)}`;
    const lines = wrap(text);
    expect(lines).toEqual([
      `Delta は${'日本語の文字列を折り返す'}${'日本語の文字列を'}`,
      `折り返す${'日本語の文字列を折り返す'}`,
    ]);
    for (const line of lines) {
      expect(measure(line, LABEL_FONT)).toBeLessThanOrEqual(MAX_TEXT_WIDTH);
    }
    // No line could have taken the first character of the next.
    for (const [index, line] of lines.slice(0, -1).entries()) {
      const next = lines[index + 1] ?? '';
      expect(measure(line + next.charAt(0), LABEL_FONT)).toBeGreaterThan(MAX_TEXT_WIDTH);
    }
  });

  it('keeps an English word and a URL whole beside Japanese text', () => {
    // Every character is 8 px wide: 33 to a line, so the URL (28) fits one.
    const narrow: TextMeasurer = (text) => text.length * 8;
    const url = 'https://extensions.gnome.org';
    expect(wrap(`GNOME の拡張は ${url} で公開する`, narrow)).toEqual([
      'GNOME の拡張は',
      `${url} で公開す`,
      'る',
    ]);
    // With no spaces at all, the breaks fall between the Japanese and the rest.
    expect(wrap(`GNOMEの拡張は${url}で公開する`, narrow)).toEqual([
      'GNOMEの拡張は',
      `${url}で公開する`,
    ]);
  });

  it.each(['。', '、', '）', '」', '！', '!'])(
    'never starts a line with %s',
    (closing) => {
      // The mark falls just past the end of the first line.
      const text = `${'字'.repeat(PER_LINE)}${closing}${'字'.repeat(10)}`;
      const lines = wrap(text);
      expect(lines.join('')).toBe(text);
      expect(lines.length).toBe(2);
      for (const line of lines) {
        expect(line.startsWith(closing)).toBe(false);
        expect(measure(line, LABEL_FONT)).toBeLessThanOrEqual(MAX_TEXT_WIDTH);
      }
      // The character before it moves down with it.
      expect(lines[1]).toBe(`字${closing}${'字'.repeat(10)}`);
    },
  );

  it.each(['（', '「'])('never ends a line with %s', (opening) => {
    // The bracket falls on the last place of the first line.
    const text = `${'字'.repeat(PER_LINE - 1)}${opening}${'字'.repeat(10)}`;
    const lines = wrap(text);
    expect(lines.join('')).toBe(text);
    for (const line of lines) {
      expect(line.endsWith(opening)).toBe(false);
      expect(measure(line, LABEL_FONT)).toBeLessThanOrEqual(MAX_TEXT_WIDTH);
    }
    expect(lines[1]).toBe(`${opening}${'字'.repeat(10)}`);
  });

  it('wraps space-separated English text at spaces', () => {
    expect(
      wrap('The quick brown fox jumps over the lazy dog and keeps running far away'),
    ).toEqual(['The quick brown fox jumps', 'over the lazy dog and keeps', 'running far away']);
  });

  it('breaks a Latin word wider than a line by characters', () => {
    const word = 'x'.repeat(PER_LINE + 13);
    expect(wrap(`a ${word} b`)).toEqual(['a', 'x'.repeat(PER_LINE), `${'x'.repeat(13)} b`]);
  });
});

describe('wrapNote', () => {
  it('starts a line at each line break, and keeps a blank line between two', () => {
    expect(wrapNote('one two\nthree\r\n\nfour\n', measure)).toEqual([
      'one two',
      'three',
      '',
      'four',
    ]);
  });

  it('still wraps a line that is too long, on its own', () => {
    // One fits a line, two do not.
    const word = 'x'.repeat(MAX_TEXT_WIDTH / 10 - 1);
    expect(wrapNote(`a\n${word} ${word}\nb`, measure)).toEqual(['a', word, word, 'b']);
  });

  it('keeps the line breaks and blank lines of a Japanese note', () => {
    expect(wrapNote('一行目です。\n\n二行目（補足）', measure)).toEqual([
      '一行目です。',
      '',
      '二行目（補足）',
    ]);
  });
});

describe('measureName', () => {
  it('is as wide as the name, up to the width a node’s text may take', () => {
    expect(measureName('Shop', measure).width).toBeGreaterThanOrEqual(40);
    expect(measureName('Shop', measure).width).toBeLessThan(45);
    expect(measureName('x'.repeat(200), measure).width).toBe(MAX_TEXT_WIDTH);
  });
});

describe('measureNode', () => {
  it('makes the box taller by a line for each line break in the note, none in the label', () => {
    const node = { id: 'n', label: 'API server', note: 'a b', lane: null, group: null };
    const one = measureNode(node, measure);
    const three = measureNode({ ...node, label: 'API\nserver', note: 'a\n\nb' }, measure);
    expect(three.labelLines).toEqual(one.labelLines);
    expect(three.size.height - one.size.height).toBe(2 * NOTE_FONT.lineHeight);
  });
});
