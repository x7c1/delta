import type { BoardNode } from '@delta/wire-gen';
import type { Size } from './geometry';
import { breakUnits } from './lineBreaks';

/**
 * How a board node is sized: from its text as it renders in the pane's font,
 * wrapped at a fixed width, so the size handed to the layout is the size the
 * node is drawn at. The node component (`BoardNodeView`) renders the
 * very lines measured here, with the type and box metrics below.
 */

/** The type of one kind of text in a node. */
export interface NodeFont {
  /** Font size, px. */
  size: number;
  /** Line height, px. */
  lineHeight: number;
  /** CSS font weight. */
  weight: number;
}

/*
 * A board at its own size reads like the conversation beside it: these are the
 * sizes of the app's `body` and `caption` text (`--delta-text-*` in index.css,
 * which says why nothing goes below 14px), as numbers for the canvas.
 */
/** A node's label. */
export const LABEL_FONT: NodeFont = { size: 16, lineHeight: 22, weight: 500 };
/** A node's note and an edge's label: smaller, and muted where drawn. */
export const NOTE_FONT: NodeFont = { size: 14, lineHeight: 20, weight: 400 };
/** A lane's name, at the top of its band, and a group's, at the top of its frame. */
export const LANE_FONT: NodeFont = { size: 14, lineHeight: 20, weight: 600 };

/** The widest a line of text in a node gets before it wraps, px. */
export const MAX_TEXT_WIDTH = 270;
/** Space between a node's border and its text, px. */
export const NODE_PADDING_X = 12;
export const NODE_PADDING_Y = 8;
/** A node's border width, px (inside the size, which is a border box). */
export const NODE_BORDER = 1;
/** Space between a node's label and its note, px. */
export const NOTE_GAP = 2;
/** Space between an edge label's box and its text, left and right, px. */
export const EDGE_LABEL_PADDING_X = 4;
/** The narrowest a node gets, so a one-letter label still reads as a box. */
const MIN_NODE_WIDTH = 48;

/** The width `text` takes in `font`, px. */
export type TextMeasurer = (text: string, font: NodeFont) => number;

/** A node's text broken into the lines it renders as, and its size. */
export interface MeasuredNode {
  labelLines: string[];
  noteLines: string[];
  size: Size;
}

/**
 * Measure text with a canvas in `fontFamily`, the font the pane renders in.
 * A page without a 2D canvas context (a test environment) falls back to a
 * rough estimate, so the pane still lays a board out there.
 */
export function createTextMeasurer(fontFamily: string): TextMeasurer {
  const context = document.createElement('canvas').getContext('2d');
  const widths = new Map<string, number>();
  return (text, font) => {
    const css = `${font.weight} ${font.size}px ${fontFamily}`;
    const key = `${css}\n${text}`;
    let width = widths.get(key);
    if (width === undefined) {
      if (context === null) {
        width = text.length * font.size * 0.6;
      } else {
        context.font = css;
        width = context.measureText(text).width;
      }
      widths.set(key, width);
    }
    return width;
  };
}

/**
 * Break `text` into lines no wider than {@link MAX_TEXT_WIDTH}, at the break
 * opportunities {@link breakUnits} finds. A space at a break is dropped, and
 * none is added where a line breaks between Japanese characters. A unit (an
 * English word, a URL) is broken by characters only when it alone is wider
 * than a line. A line break in `text` counts as a space (see {@link wrapNote}).
 */
export function wrapText(
  text: string,
  font: NodeFont,
  measure: TextMeasurer,
): string[] {
  const lines: string[] = [];
  let line = '';
  for (const unit of breakUnits(text)) {
    const candidate =
      line === '' ? unit.text : `${line}${unit.spaceBefore ? ' ' : ''}${unit.text}`;
    if (measure(candidate, font) <= MAX_TEXT_WIDTH) {
      line = candidate;
      continue;
    }
    if (line !== '') {
      lines.push(line);
    }
    line = '';
    // A unit wider than a line on its own is broken by characters.
    for (const char of unit.text) {
      if (line !== '' && measure(line + char, font) > MAX_TEXT_WIDTH) {
        lines.push(line);
        line = '';
      }
      line += char;
    }
  }
  if (line !== '' || lines.length === 0) {
    lines.push(line);
  }
  return lines;
}

/**
 * Break a note into lines as {@link wrapText} does, starting a new one at each
 * line break in it too; a blank line between two others stays, as `''`.
 */
export function wrapNote(note: string, measure: TextMeasurer): string[] {
  return note
    .trim()
    .split(/\r\n|\r|\n/)
    .flatMap((line) => wrapText(line, NOTE_FONT, measure));
}

/**
 * The box an edge label renders in: one line of {@link NOTE_FONT}, unwrapped,
 * with {@link EDGE_LABEL_PADDING_X} on each side.
 */
export function measureEdgeLabel(label: string, measure: TextMeasurer): Size {
  return {
    width: Math.ceil(measure(label, NOTE_FONT)) + 2 * EDGE_LABEL_PADDING_X,
    height: NOTE_FONT.lineHeight,
  };
}

/**
 * The box a lane's or a group's name renders in: one line of {@link LANE_FONT}, no wider
 * than a node's text gets ({@link MAX_TEXT_WIDTH}); a longer name is cut short
 * where it is drawn. A pixel is added, so rounding cuts no name that fits.
 */
export function measureName(name: string, measure: TextMeasurer): Size {
  return {
    width: Math.min(MAX_TEXT_WIDTH, Math.ceil(measure(name, LANE_FONT)) + 1),
    height: LANE_FONT.lineHeight,
  };
}

/** Wrap a node's label and note and size the box that holds them. */
export function measureNode(
  node: BoardNode,
  measure: TextMeasurer,
): MeasuredNode {
  const labelLines = wrapText(node.label, LABEL_FONT, measure);
  const noteLines =
    node.note === null ? [] : wrapNote(node.note, measure);
  const textWidth = Math.max(
    ...labelLines.map((line) => measure(line, LABEL_FONT)),
    ...noteLines.map((line) => measure(line, NOTE_FONT)),
  );
  const textHeight =
    labelLines.length * LABEL_FONT.lineHeight +
    (noteLines.length === 0
      ? 0
      : NOTE_GAP + noteLines.length * NOTE_FONT.lineHeight);
  return {
    labelLines,
    noteLines,
    size: {
      width: Math.max(
        MIN_NODE_WIDTH,
        Math.ceil(textWidth) + 2 * (NODE_PADDING_X + NODE_BORDER),
      ),
      height: textHeight + 2 * (NODE_PADDING_Y + NODE_BORDER),
    },
  };
}
