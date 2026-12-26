import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, join } from 'node:path';

/** How long a map is kept after the last build that made it. */
export const KEPT_DAYS = 90;

/** What `keepSourceMaps` writes, the temporary names included. */
const KEPT_FILE = /\.js\.map(\.\d+\.tmp)?$/;

/**
 * Moves the source maps in the build output `dist` to `store`, and drops the
 * maps in `store` older than `KEPT_DAYS`. A map keeps its file's name, which
 * has a hash of the JavaScript file's content, so builds can share `store`.
 *
 * Throws when a JavaScript file has no map, or when a map is left in `dist`,
 * whose every file is compiled into the server.
 */
export function keepSourceMaps(
  dist: string,
  store: string,
): { kept: string[]; dropped: string[] } {
  const built = filesIn(dist);
  const withoutMap = built.filter(
    (file) => /^assets\/.*\.js$/.test(file) && !built.includes(`${file}.map`),
  );
  if (withoutMap.length > 0) {
    throw new Error(`the build made no source map for ${withoutMap.join(', ')}`);
  }

  mkdirSync(store, { recursive: true });
  const maps = built.filter((file) => file.endsWith('.js.map'));
  const kept = maps.map((file) => {
    const name = basename(file);
    const temporary = join(store, `${name}.${process.pid}.tmp`);
    // Copied, because the store may be on another file system, and renamed, so
    // that a reader never finds half a map. The copy's time is now.
    copyFileSync(join(dist, file), temporary);
    renameSync(temporary, join(store, name));
    rmSync(join(dist, file));
    return name;
  });

  const left = filesIn(dist).filter((file) => file.endsWith('.map'));
  if (left.length > 0) {
    throw new Error(`source maps are left in the build output: ${left.join(', ')}`);
  }
  return { kept, dropped: dropOldMaps(store) };
}

function dropOldMaps(store: string): string[] {
  const oldest = Date.now() - KEPT_DAYS * 24 * 60 * 60 * 1000;
  return readdirSync(store).filter((name) => {
    if (!KEPT_FILE.test(name)) {
      return false;
    }
    const file = join(store, name);
    // Another build may have dropped or renamed it in the meantime.
    const modified = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    if (modified === undefined || modified >= oldest) {
      return false;
    }
    rmSync(file, { force: true });
    return true;
  });
}

function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' });
}
