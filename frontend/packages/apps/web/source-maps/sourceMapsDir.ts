import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

/**
 * Where `make web-dist` keeps the source maps of the builds it made, and
 * `make resolve-stack` looks them up: `DELTA_SOURCE_MAPS_DIR`, or a directory
 * in the user's cache. It is outside the checkout, which may be a worktree that
 * is deleted while its build is still in use.
 */
export function sourceMapsDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: string = process.platform,
  home: string = homedir(),
): string {
  const chosen = env.DELTA_SOURCE_MAPS_DIR;
  if (chosen) {
    // The build and the lookup run in different directories.
    if (!isAbsolute(chosen)) {
      throw new Error(`DELTA_SOURCE_MAPS_DIR must be an absolute path: ${chosen}`);
    }
    return chosen;
  }
  return join(cacheDir(env, platform, home), 'delta-source-maps');
}

function cacheDir(
  { XDG_CACHE_HOME }: Readonly<Record<string, string | undefined>>,
  platform: string,
  home: string,
): string {
  if (platform === 'darwin') {
    return join(home, 'Library/Caches');
  }
  // The XDG specification has a relative path ignored.
  return XDG_CACHE_HOME && isAbsolute(XDG_CACHE_HOME)
    ? XDG_CACHE_HOME
    : join(home, '.cache');
}
