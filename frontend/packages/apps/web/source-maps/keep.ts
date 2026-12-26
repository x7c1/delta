/**
 * Moves the source maps out of `dist/`, whose every file is compiled into the
 * server, to where `make resolve-stack` finds them. `make web-dist` runs it
 * after the build. Node runs this file as is, so it and what it imports hold
 * only types Node can strip.
 */
import { join } from 'node:path';
import { KEPT_DAYS, keepSourceMaps } from './keepSourceMaps.ts';
import { sourceMapsDir } from './sourceMapsDir.ts';

try {
  const store = sourceMapsDir();
  const { kept, dropped } = keepSourceMaps(join(import.meta.dirname, '../dist'), store);
  console.log(
    `source maps: moved ${kept.length} to ${store}, dropped ${dropped.length} older than ${KEPT_DAYS} days`,
  );
} catch (error) {
  console.error(`source maps: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
