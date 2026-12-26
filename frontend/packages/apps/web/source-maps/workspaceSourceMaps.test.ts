import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { build, type Rollup } from 'vite';
import { workspaceSourceMaps } from './workspaceSourceMaps';

it("leads to a workspace package's source, without changing the code", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'delta-workspace-maps-')));
  try {
    const dist = join(root, 'packages/ui/kit/dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(
      join(dist, 'kit.js'),
      'export function fail() { throw new Error("x"); }\n//# sourceMappingURL=kit.js.map\n',
    );
    writeFileSync(
      join(dist, 'kit.js.map'),
      JSON.stringify({ version: 3, sources: ['../src/kit.ts'], names: [], mappings: 'AAAA' }),
    );
    writeFileSync(join(root, 'main.js'), "import { fail } from './packages/ui/kit/dist/kit.js';\nfail();\n");

    const bundle = async (plugins: ReturnType<typeof workspaceSourceMaps>[]) => {
      const { output } = (await build({
        configFile: false,
        logLevel: 'silent',
        root,
        plugins,
        build: {
          write: false,
          sourcemap: 'hidden',
          rollupOptions: { input: join(root, 'main.js') },
        },
      })) as Rollup.RollupOutput;
      return output[0];
    };
    const plain = await bundle([]);
    const mapped = await bundle([workspaceSourceMaps()]);

    expect(plain.map?.sources.join()).toContain('kit/dist/kit.js');
    expect(mapped.map?.sources.join()).toContain('kit/src/kit.ts');
    expect(mapped.map?.sources.join()).not.toContain('kit/dist/kit.js');
    expect(mapped.fileName).toBe(plain.fileName);
    expect(mapped.code).toBe(plain.code);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
