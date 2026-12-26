import { existsSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/** A file a workspace package's own build wrote (`packages/<layer>/<name>/dist/`). */
const WORKSPACE_OUTPUT = /\/packages\/[^/]+\/[^/]+\/dist\/.*\.js$/;

/**
 * Loads the workspace packages' files with the source maps `tsc` wrote next to
 * them, so that the bundle's maps lead to the packages' TypeScript sources
 * rather than to their build output, which Vite does not do by itself.
 */
export function workspaceSourceMaps(): Plugin {
  return {
    name: 'delta-workspace-source-maps',
    apply: 'build',
    load(id) {
      if (!WORKSPACE_OUTPUT.test(id) || id.includes('/node_modules/')) {
        return null;
      }
      const map = `${id}.map`;
      return existsSync(map)
        ? { code: readFileSync(id, 'utf8'), map: readFileSync(map, 'utf8') }
        : null;
    },
  };
}
