/**
 * Where a node's text may break into lines, for mixed Japanese and Latin text:
 * at whitespace, and before and after a CJK character, so Japanese text,
 * which has no spaces between words, fills lines without waiting for one.
 * A run of other characters (an English word, a path, a URL) has no break
 * inside it. Kinsoku is kept by allowing no break before closing punctuation
 * and small marks, and none after an opening bracket, so they stay with their
 * neighbour.
 */

/** A piece of text with no break opportunity inside it. */
export interface BreakUnit {
  text: string;
  /** Whether whitespace separates it from the unit before it. */
  spaceBefore: boolean;
}

/** Characters that may not start a line. */
const NO_BREAK_BEFORE = new Set([
  // Closing brackets and quotes.
  '）', '」', '』', '】', '〕', '〉', '》', '〙', '〛', '｝', '］', '’', '”',
  // Japanese punctuation and marks.
  '。', '、', '・', 'ー', '！', '？', '：', '；', '，', '．', '…', '‥',
  '々', 'ゝ', 'ゞ', 'ヽ', 'ヾ', '〜', '～',
  // Small kana.
  'ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ', 'っ', 'ゃ', 'ゅ', 'ょ', 'ゎ', 'ゕ', 'ゖ',
  'ァ', 'ィ', 'ゥ', 'ェ', 'ォ', 'ッ', 'ャ', 'ュ', 'ョ', 'ヮ', 'ヵ', 'ヶ',
  // ASCII counterparts, which matter where they follow CJK text.
  ')', ']', '}', '!', '?', '.', ',', ':', ';',
]);

/** Characters that may not end a line. */
const NO_BREAK_AFTER = new Set([
  '（', '「', '『', '【', '〔', '〈', '《', '〘', '〚', '｛', '［', '‘', '“',
  '(', '[', '{',
]);

/**
 * Whether `char` is a CJK character: kanji, kana, CJK punctuation or a
 * full-width form. A line may break on either side of one.
 */
function isCjk(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x2e80 && code <= 0x2fdf) || // CJK radicals
    (code >= 0x3000 && code <= 0x30ff) || // CJK punctuation, hiragana, katakana
    (code >= 0x31f0 && code <= 0x31ff) || // katakana phonetic extensions
    (code >= 0x3400 && code <= 0x4dbf) || // CJK extension A
    (code >= 0x4e00 && code <= 0x9fff) || // CJK unified ideographs
    (code >= 0xf900 && code <= 0xfaff) || // CJK compatibility ideographs
    (code >= 0xff00 && code <= 0xffef) || // half-width and full-width forms
    (code >= 0x20000 && code <= 0x3ffff) // CJK extensions B and later
  );
}

/** Whether a line may break between `before` and `after`, within a word. */
function canBreakBetween(before: string, after: string): boolean {
  if (NO_BREAK_BEFORE.has(after) || NO_BREAK_AFTER.has(before)) {
    return false;
  }
  return isCjk(before) || isCjk(after);
}

/**
 * Split `text` into the units a line is filled with; a line may break only
 * between two of them. Whitespace, line breaks included, separates units and
 * is not part of any.
 */
export function breakUnits(text: string): BreakUnit[] {
  const units: BreakUnit[] = [];
  for (const word of text.split(/\s+/).filter((part) => part.length > 0)) {
    let unit = '';
    let previous = '';
    let spaceBefore = units.length > 0;
    for (const char of word) {
      if (unit !== '' && canBreakBetween(previous, char)) {
        units.push({ text: unit, spaceBefore });
        unit = '';
        spaceBefore = false;
      }
      unit += char;
      previous = char;
    }
    units.push({ text: unit, spaceBefore });
  }
  return units;
}
