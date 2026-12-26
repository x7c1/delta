import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { missingMapsAdvice } from './missingMapsAdvice';
import { resolveStack } from './resolveStack';

const ORIGIN = 'http://127.0.0.1:7878';
const GRAPH = 'frontend/packages/apps/web/src/board/graph.ts:12:5 [nodes]';
const PANE = 'frontend/packages/ui/ui-kit/src/Pane.tsx:40:3';

let maps: string;

beforeEach(() => {
  maps = mkdtempSync(join(tmpdir(), 'delta-resolve-stack-'));
  writeFileSync(
    join(maps, 'index-CKbr6k_-.js.map'),
    JSON.stringify({
      version: 3,
      names: ['nodes'],
      sources: ['../../src/board/graph.ts', '../../../../ui/ui-kit/src/Pane.tsx'],
      // Per line of the built file: [column, source, line, column, name], from 0.
      mappings: [
        [],
        [
          [100, 0, 11, 4, 0],
          [200, 1, 39, 2],
        ],
      ],
    }),
  );
});

afterEach(() => rmSync(maps, { recursive: true, force: true }));

const resolved = (input: string) => resolveStack(input, maps).text;

describe('resolveStack', () => {
  it("resolves WebKit's stack", () => {
    expect(
      resolved(
        [
          `Xe@${ORIGIN}/assets/index-CKbr6k_-.js:2:101`,
          `@${ORIGIN}/assets/index-CKbr6k_-.js:2:215`,
          'forEach@[native code]',
          '/assets/index-CKbr6k_-.js:2:101',
        ].join('\n'),
      ),
    ).toBe([`Xe@${GRAPH}`, `@${PANE}`, 'forEach@[native code]', GRAPH].join('\n'));
  });

  it("resolves Chromium's stack", () => {
    expect(
      resolved(
        [
          "TypeError: Cannot read properties of null (reading 'map')",
          `    at Xe (${ORIGIN}/assets/index-CKbr6k_-.js:2:101)`,
          `    at async ${ORIGIN}/assets/index-CKbr6k_-.js:2:201`,
          '    at Array.map (<anonymous>)',
          '',
        ].join('\n'),
      ),
    ).toBe(
      [
        "TypeError: Cannot read properties of null (reading 'map')",
        `    at Xe (${GRAPH})`,
        `    at async ${PANE}`,
        '    at Array.map (<anonymous>)',
        '',
      ].join('\n'),
    );
  });

  it("resolves React's component stack", () => {
    expect(
      resolved(
        `\n    at Ze (${ORIGIN}/assets/index-CKbr6k_-.js:2:201)\n    at div\n    at Suspense`,
      ),
    ).toBe(`\n    at Ze (${PANE})\n    at div\n    at Suspense`);
  });

  it('writes the stacks of a log line below it', () => {
    const frame = `${ORIGIN}/assets/index-CKbr6k_-.js:2`;
    const line =
      '2026-12-26T10:20:31.512843Z ERROR delta_server::frontend: frontend failure ' +
      'operation="region.board" error="Error: \\" stack=\\"no" count=1 page_build="v0.8.0" ' +
      `server_build="v0.8.0" stack="at Xe (${frame}:101)\\n    at y (\\u{1b}[2J)" ` +
      `component_stack="at Ze (${frame}:201)\\n    at div" ` +
      `cause="Error: \\"offline\\"\\nXe@${frame}:101"`;
    const expected = [
      '2026-12-26T10:20:31.512843Z ERROR delta_server::frontend: frontend failure ' +
        'operation="region.board" error="Error: \\" stack=\\"no" count=1 page_build="v0.8.0" ' +
        'server_build="v0.8.0"',
      'stack:',
      `    at Xe (${GRAPH})`,
      '    at y (\\u{1b}[2J)',
      'component_stack:',
      `    at Ze (${PANE})`,
      '    at div',
      'cause:',
      '    Error: "offline"',
      `    Xe@${GRAPH}`,
    ].join('\n');

    expect(resolved(line)).toBe(expected);
    // As a terminal shows the log, with colours.
    const coloured = line.replace(/ (\w+)=/g, ' \u001b[3m$1\u001b[0m\u001b[2m=\u001b[0m');
    expect(resolved(coloured)).toBe(expected);
    expect(resolved(`${line}\nanother line`)).toBe(`${expected}\nanother line`);
  });

  it('keeps a frame it cannot resolve as it is', () => {
    const input = [
      // No mapping there, no such line, and no column 0.
      `at a (${ORIGIN}/assets/index-CKbr6k_-.js:2:5)`,
      `at b (${ORIGIN}/assets/index-CKbr6k_-.js:9:1)`,
      `at c (${ORIGIN}/assets/index-CKbr6k_-.js:2:0)`,
      // Cut in the middle of the column, by the page or the server.
      `at d (${ORIGIN}/assets/index-CKbr6k_-.js:2:101… (cut)`,
      // The development server's file, which is not a built one.
      'at e (http://localhost:5173/src/main.tsx?t=1:2:101)',
      'at f (<anonymous>)',
    ].join('\n');
    expect(resolveStack(input, maps)).toEqual({ text: input, missing: [] });
  });

  it('names the files whose map is missing, with their build', () => {
    const line = (build: string) =>
      `x page_build="${build}" stack="at a (/assets/gone-1.js:1:2)\\nat b (/assets/gone-2.js:1:2)\\nat c (/assets/gone-1.js:3:4)"`;
    const { text, missing } = resolveStack(
      `${line('v0.8.0')}\nat d (/assets/gone-3.js:1:2)`,
      maps,
    );
    expect(text).toContain('at a (/assets/gone-1.js:1:2)');
    expect(missing).toEqual([
      { build: 'v0.8.0', files: ['gone-1.js', 'gone-2.js'] },
      { build: undefined, files: ['gone-3.js'] },
    ]);
  });

  it('refuses a file that is not a source map', () => {
    writeFileSync(join(maps, 'bad-1.js.map'), 'x');
    expect(() => resolved('/assets/bad-1.js:1:2')).toThrow(/bad-1\.js\.map is not a source map/);
  });
});

describe('missingMapsAdvice', () => {
  const advice = (build: string | undefined) =>
    missingMapsAdvice({ build, files: ['gone-1.js'] }, '/maps');

  it('names the file, the directory and the commit to build', () => {
    expect(advice('v0.8.0')).toContain('No source map in /maps for:\n  gone-1.js\n');
    expect(advice('v0.8.0')).toMatch(
      /git checkout v0\.8\.0\n[^]*DELTA_BUILD_ORIGIN=release make web-dist/,
    );
    expect(advice('v0.8.0+dev.a1b2c3d')).toMatch(
      /git checkout a1b2c3d\n[^]*DELTA_BUILD_ORIGIN=local make web-dist/,
    );
  });

  it('says where to read on when the commit makes no maps', () => {
    for (const build of [undefined, 'v0.8.0', 'v0.8.0+dev.a1b2c3d']) {
      expect(advice(build)).toContain('docs/guides/development/logging.md');
    }
  });

  it('gives no command for a build that names no commit', () => {
    expect(advice(undefined)).toMatch(/page_build[^]*make web-dist/);
    for (const build of ['v0.8.0+dev.unknown', 'v0.8.0; rm -rf ~']) {
      expect(advice(build)).toContain('names no commit');
      expect(advice(build)).not.toContain('git checkout');
    }
  });
});
