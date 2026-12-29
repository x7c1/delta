import type { GithubRepository } from '@delta/wire-gen';

/**
 * The account's recent GitHub repositories, for the Repository tab's GitHub
 * list. `x7c1/delta` is also among the repositories Delta knows (see
 * `mockRepositories`), so the tab's de-duplication is exercisable; `x7c1/big`
 * is large (about 1.8 GB) with no clone, so the large-repository notice shows
 * on picking it; `x7c1/empty` has no commit, so it cannot be picked.
 */
export function mockGithubRepositories(): GithubRepository[] {
  return [
    {
      owner: 'x7c1',
      name: 'delta',
      disk_usage_kb: 48_000,
      pushed_at: '2026-12-28T09:00:00Z',
      default_branch: 'main',
      has_local_clone: true,
    },
    {
      owner: 'x7c1',
      name: 'notes',
      disk_usage_kb: 1_200,
      pushed_at: '2026-12-20T09:00:00Z',
      default_branch: 'main',
      has_local_clone: false,
    },
    {
      owner: 'x7c1',
      name: 'big',
      disk_usage_kb: 1_887_437,
      pushed_at: '2026-12-10T09:00:00Z',
      default_branch: 'main',
      has_local_clone: false,
    },
    {
      owner: 'x7c1',
      name: 'empty',
      disk_usage_kb: 0,
      pushed_at: null,
      default_branch: null,
      has_local_clone: false,
    },
  ];
}

/**
 * A repository outside the account's own, which only a lookup by name finds —
 * as `rust-lang/cargo` would be for most accounts.
 */
export function mockLookupOnlyRepository(): GithubRepository {
  return {
    owner: 'rust-lang',
    name: 'cargo',
    disk_usage_kb: 250_000,
    pushed_at: null,
    default_branch: 'master',
    has_local_clone: false,
  };
}
