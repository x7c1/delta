import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';

/** The directory the sources in a map are relative to, from the repository's root. */
const ASSETS_DIR = 'frontend/packages/apps/web/dist/assets/';

/**
 * A position in a built file, in any form of stack:
 * `/assets/<file>.js:<line>:<column>`, with the origin in front of it when there
 * is one. A position followed by `…` does not match: the text was cut there, so
 * the column may have lost digits.
 */
const POSITION =
  /(?:[a-z][a-z\d+.-]*:\/\/[^\s/()@"]*)?\/assets\/([^\s/()@":?]+\.js):(\d+):(\d+)(?![\d…])/g;

/** The fields of a log line that hold a stack. The last may lack its end. */
const STACK_FIELD = / (stack|component_stack|cause)="((?:[^"\\]|\\.)*)(?:"|$)/g;

const PAGE_BUILD_FIELD = / page_build="([^"\\]*)"/;

// eslint-disable-next-line no-control-regex -- the colours of a log on a terminal
const COLOUR = /\u001b\[[\d;]*m/g;

/** Built files whose map is not in the directory, by the build that has them. */
export interface MissingMaps {
  /** The page build the log line names; undefined for a stack on its own. */
  build: string | undefined;
  files: string[];
}

/**
 * `input` with each position in a built file replaced by the place in the
 * source, `<file>:<line>:<column>`, and the name the source has there in
 * brackets. A position that cannot be resolved is left as it is.
 *
 * `input` is a stack of any engine, or lines of the server's log, whose stacks
 * are written below the line with their line breaks.
 */
export function resolveStack(
  input: string,
  mapsDir: string,
): { text: string; missing: MissingMaps[] } {
  const maps = new Map<string, TraceMap | undefined>();
  const missing = new Map<string | undefined, Set<string>>();

  const mapOf = (file: string): TraceMap | undefined => {
    if (!maps.has(file)) {
      maps.set(file, readMap(join(mapsDir, `${file}.map`)));
    }
    return maps.get(file);
  };

  const resolvePositions = (text: string, build: string | undefined): string =>
    text.replace(POSITION, (position, file: string, line: string, column: string) => {
      const map = mapOf(file);
      if (map === undefined) {
        const files = missing.get(build) ?? new Set();
        missing.set(build, files.add(file));
        return position;
      }
      return sourcePosition(map, Number(line), Number(column)) ?? position;
    });

  const resolveLine = (line: string): string => {
    const build = PAGE_BUILD_FIELD.exec(line)?.[1];
    const stacks: string[] = [];
    const rest = line.replace(STACK_FIELD, (_field, name: string, value: string) => {
      const frames = unescape(value).split('\n');
      stacks.push(`${name}:`, ...frames.map((frame) => `    ${frame.trim()}`));
      return '';
    });
    return resolvePositions([rest, ...stacks].join('\n'), build);
  };

  const text = input.replace(COLOUR, '').split('\n').map(resolveLine).join('\n');
  return {
    text,
    missing: [...missing].map(([build, files]) => ({ build, files: [...files] })),
  };
}

function readMap(path: string): TraceMap | undefined {
  let json: string;
  try {
    json = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  try {
    return new TraceMap(json, ASSETS_DIR);
  } catch (error) {
    throw new Error(`${path} is not a source map`, { cause: error });
  }
}

/** Stacks count columns from 1, and source maps from 0. */
function sourcePosition(map: TraceMap, line: number, column: number): string | undefined {
  if (line < 1 || column < 1) {
    return undefined;
  }
  const found = originalPositionFor(map, { line, column: column - 1 });
  if (found.source === null) {
    return undefined;
  }
  const name = found.name === null ? '' : ` [${found.name}]`;
  return `${found.source}:${found.line}:${found.column + 1}${name}`;
}

/**
 * Undoes the escapes the log's formatter puts in a quoted value, except those
 * of control characters, which must not reach a terminal.
 */
function unescape(value: string): string {
  return value.replace(/\\(.)/g, (escape, character: string) => {
    switch (character) {
      case 'n':
        return '\n';
      case 't':
        return '\t';
      case '"':
      case "'":
      case '\\':
        return character;
      default:
        return escape;
    }
  });
}
