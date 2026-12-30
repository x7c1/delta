import type { Plugin } from 'vite';

// Fails a production build when any emitted JavaScript chunk exceeds its
// budget (1 kB = 1000 bytes, the unit Vite reports chunk sizes in), instead of
// printing a warning nobody reads. Every chunk gets `limitKb`, except a chunk
// named in `chunkLimitsKb` (by its Rollup chunk name, e.g. `elkWorker` for the
// worker entry `elkWorker.ts`), which gets its own. The
// budgets and their rationale live in `vite.config.ts`. Build only: the dev
// server serves unbundled modules. Sizes are read in `generateBundle`, after
// Vite has minified each chunk in `renderChunk`, and measured in UTF-8 bytes
// the way Vite's own chunk-size warning measures them.
export function bundleBudget(
  limitKb: number,
  chunkLimitsKb: Readonly<Record<string, number>> = {},
): Plugin {
  return {
    name: 'delta-bundle-budget',
    apply: 'build',
    generateBundle(_options, bundle) {
      const utf8 = new TextEncoder();
      const oversized: string[] = [];
      const limitNames = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') {
          continue;
        }
        const ownLimitKb = chunkLimitsKb[output.name];
        const chunkLimitKb = ownLimitKb ?? limitKb;
        const sizeKb = utf8.encode(output.code).length / 1000;
        if (sizeKb > chunkLimitKb) {
          oversized.push(
            `${output.fileName} (${sizeKb.toFixed(2)} kB > ${chunkLimitKb} kB limit)`,
          );
          limitNames.add(ownLimitKb === undefined ? 'BUNDLE_BUDGET_KB' : 'CHUNK_BUDGETS_KB');
        }
      }
      if (oversized.length > 0) {
        this.error(
          `Bundle budget exceeded: ${oversized.join(', ')}. ` +
            `See ${[...limitNames].sort().join(' and ')} in frontend/packages/apps/web/vite.config.ts.`,
        );
      }
    },
  };
}
