import type { RepositoryRef } from '@delta/wire-gen';
import { MOCK_DELTA_HOME } from './storageFixtures';

/**
 * The key Delta's clones are matched by: `owner/repo`, lowercased, since
 * GitHub names match whatever their case (as the server matches the owner and
 * repository directories already in its home).
 */
export function repositoryKey(repository: RepositoryRef): string {
  return `${repository.owner}/${repository.name}`.toLowerCase();
}

/** Where Delta keeps its own clone of `repository`: `<home>/repos/<owner>/<repo>`. */
export function deltaClonePath(repository: RepositoryRef): string {
  return `${MOCK_DELTA_HOME}/repos/${repository.owner}/${repository.name}`;
}

/**
 * Whether the server takes `name` as a GitHub owner or repository name: ASCII
 * letters, digits, `.`, `_` and `-`, not beginning with `-`, and not `.`, `..`
 * or `.git` (a leading `.`, as in `.github`, is taken).
 */
export function isGitHubName(name: string): boolean {
  return (
    /^[A-Za-z0-9._][A-Za-z0-9._-]*$/.test(name) &&
    name !== '.' &&
    name !== '..' &&
    name.toLowerCase() !== '.git'
  );
}

/**
 * The reason the mock's failed clone ends a preparing session with, worded as
 * the server words it: naming the repository and carrying `gh`'s own message.
 */
export function cloneFailureReason(
  repository: RepositoryRef,
  message: string,
): string {
  return `could not clone ${repository.owner}/${repository.name}: ${message}`;
}
