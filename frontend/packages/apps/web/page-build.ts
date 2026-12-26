import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const CARGO_TOML = path.resolve(import.meta.dirname, '../../../../backend/Cargo.toml');

/** The workspace version in the text of `backend/Cargo.toml`. */
export function workspaceVersion(cargoToml: string): string {
  const section = cargoToml.split(/^\[workspace\.package\]$/m)[1]?.split(/^\[/m)[0];
  const version = section && /^version\s*=\s*"([^"]+)"/m.exec(section)?.[1];
  if (!version) {
    throw new Error('backend/Cargo.toml has no version under [workspace.package]');
  }
  return version;
}

/** The short sha of the checkout's commit, or `unknown` outside a repository. */
function commitSha(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
}

/**
 * The version string this page is built as, in the server's own form
 * (`version.rs` in `delta-server`): `v<version>` for a build made with
 * `DELTA_BUILD_ORIGIN=release`, `v<version>+dev.<short-sha>` for any other.
 */
export function pageBuild(
  origin: string | undefined = process.env.DELTA_BUILD_ORIGIN,
  sha: () => string = commitSha,
): string {
  const version = workspaceVersion(readFileSync(CARGO_TOML, 'utf8'));
  return origin === 'release' ? `v${version}` : `v${version}+dev.${sha()}`;
}
