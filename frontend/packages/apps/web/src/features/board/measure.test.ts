import { describe, expect, it } from 'vitest';
import {
  MAX_TEXT_WIDTH,
  measureLaneName,
  measureNode,
  NOTE_FONT,
  wrapNote,
  type TextMeasurer,
} from './measure';

/** Every character is 10 px wide. */
const measure: TextMeasurer = (text) => text.length * 10;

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
});

describe('measureLaneName', () => {
  it('is as wide as the name, up to the width a node’s text may take', () => {
    expect(measureLaneName('Shop', measure).width).toBeGreaterThanOrEqual(40);
    expect(measureLaneName('Shop', measure).width).toBeLessThan(45);
    expect(measureLaneName('x'.repeat(200), measure).width).toBe(MAX_TEXT_WIDTH);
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
