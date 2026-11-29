import type { DraftInsertion } from './insertAtSelection';

/**
 * Turn `text` into a Markdown quote block: every line prefixed with `> `, and
 * the block closed by a newline so whatever follows it — the rest of the draft,
 * or what the user types next — starts on a line of its own. Line endings are
 * normalized to `\n` first, so a selection copied out of CRLF text does not
 * leave a stray `\r` at the end of each quoted line.
 */
export function toQuoteBlock(text: string): string {
  return `${text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n`;
}

/**
 * Insert `text` into `draft` as a Markdown quote block, without replacing
 * anything — the pure core of the transcript selection toolbar's "Quote".
 *
 * The block never lands in the middle of a line: it goes at the start of the
 * line after the one the caret is on, so the line being typed stays whole and
 * everything below the block keeps its place.
 *
 * - An empty draft gets the block at the start.
 * - A caret with a newline after it puts the block right after that newline.
 * - A caret on the last line (no newline after it) appends a newline to the
 *   draft first, then the block.
 * - `caret === null` means the caret is unknown (no textarea, or one that has
 *   never held the caret), and reads as the end of the draft.
 *
 * The caret is clamped to the draft, so one left over from a longer draft
 * cannot slice past its end. The returned caret sits immediately after the
 * inserted block.
 */
export function insertQuote(
  draft: string,
  caret: number | null,
  text: string,
): DraftInsertion {
  const block = toQuoteBlock(text);
  if (draft.length === 0) {
    return { next: block, caret: block.length };
  }
  const at =
    caret === null ? draft.length : Math.min(Math.max(caret, 0), draft.length);
  const newline = draft.indexOf('\n', at);
  if (newline === -1) {
    const next = `${draft}\n${block}`;
    return { next, caret: next.length };
  }
  const insertAt = newline + 1;
  return {
    next: `${draft.slice(0, insertAt)}${block}${draft.slice(insertAt)}`,
    caret: insertAt + block.length,
  };
}
