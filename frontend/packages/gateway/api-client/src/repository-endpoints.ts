import type {
  CloneRepositoryRequest,
  CloneRoot,
  CloneRootsResponse,
  CreateCloneRootRequest,
  GithubRepositoriesResponse,
  GithubRepositoryLookupResponse,
  PullRequestsResponse,
  RepositoriesResponse,
} from '@delta/wire-gen';
import { WorkdirEndpoints } from './workdir-endpoints';

/** The two PR-list lenses backed by the `gh search`-powered endpoint. */
export type PullRequestLens = 'reviewer' | 'author';

/**
 * Repositories, pull requests, cloning and the clone roots clones live in.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class RepositoryEndpoints extends WorkdirEndpoints {
  /**
   * `GET /api/repositories` — registered repositories for the new-session
   * Repository tab, most-recently-active first. Each entry bundles its
   * known clones (one per `(repo_root, requested_workdir)` pair) under a
   * single identity key derived from the repo's `origin` URL. Clones
   * whose path no longer exists on disk are filtered out server-side.
   */
  getRepositories(): Promise<RepositoriesResponse> {
    return this.request<RepositoriesResponse>('/api/repositories');
  }

  /**
   * `GET /api/prs?lens=…` — open pull requests for the new-session PR
   * tab, one of two lenses:
   *
   * - `reviewer` — open PRs that requested the authenticated user's
   *   review, drafts excluded;
   * - `author` — open PRs the authenticated user authored, drafts
   *   included.
   *
   * The server reports `gh_available: false` when the `gh` CLI is not
   * installed or `gh auth status` fails, so a host without gh still
   * returns 200 with an empty list — the PR tab renders an inline
   * "run `gh auth login`" hint rather than treating it as an error.
   * Each row carries `has_local_clone` derived by the use case so the
   * UI can gate the click → composer pre-fill.
   */
  getPullRequests(lens: PullRequestLens): Promise<PullRequestsResponse> {
    return this.request<PullRequestsResponse>(
      `/api/prs?lens=${encodeURIComponent(lens)}`,
    );
  }

  /**
   * `GET /api/github/repositories` — the 30 most recently pushed GitHub
   * repositories the account can see, archived ones left out, for the
   * Repository tab. Like {@link getPullRequests}, a host whose `gh` is missing
   * or logged out answers `200` with `gh_available: false` and no rows. Each
   * row's `has_local_clone` says whether Delta already has a clone of it.
   */
  getGithubRepositories(): Promise<GithubRepositoriesResponse> {
    return this.request<GithubRepositoriesResponse>('/api/github/repositories');
  }

  /**
   * `GET /api/github/repositories/search?q=…` — the top 30 GitHub
   * repositories whose name matches `text` (within `owner`'s alone when it is
   * `owner/partial`), in the shape of {@link getGithubRepositories}; `has_more`
   * says there are more matches than listed. The server reuses an answer for a
   * minute.
   */
  searchGithubRepositories(text: string): Promise<GithubRepositoriesResponse> {
    return this.request<GithubRepositoriesResponse>(
      `/api/github/repositories/search?q=${encodeURIComponent(text)}`,
    );
  }

  /**
   * `GET /api/github/repositories/lookup?repository=…` — one repository named
   * by `owner/repo` or a GitHub URL. A repository GitHub does not show this
   * account is a `404` with code `github_repository_not_found`, surfaced as
   * {@link ApiError}.
   */
  lookupGithubRepository(
    repository: string,
  ): Promise<GithubRepositoryLookupResponse> {
    return this.request<GithubRepositoryLookupResponse>(
      `/api/github/repositories/lookup?repository=${encodeURIComponent(repository)}`,
    );
  }

  /**
   * `POST /api/repositories/clone` — clone a repository the user has no local
   * clone of into a registered clone root (`202`, no body).
   *
   * The clone runs as a background job on the server: the outcome arrives on
   * `/ws` as `repository_clone_completed` / `repository_clone_failed`, never in
   * this response. Requesting a destination that is already being cloned joins
   * that job rather than starting a second one, so a double-click is harmless.
   *
   * An unregistered `clone_root` is a `400` with code
   * `clone_root_not_registered`; an existing `<clone_root>/<repo_name>` is a
   * `409` with code `clone_dest_exists`. Both surface as {@link ApiError}.
   */
  cloneRepository(body: CloneRepositoryRequest): Promise<void> {
    return this.requestNoContent('/api/repositories/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `GET /api/clone-roots` — registered clone roots, newest first. Each clone
   * root is a directory where the user's git clones live; the Repository tab
   * probes its direct children for clones on every refetch, surfacing clones
   * the user has not yet started a session in.
   */
  getCloneRoots(): Promise<CloneRootsResponse> {
    return this.request<CloneRootsResponse>('/api/clone-roots');
  }

  /**
   * `POST /api/clone-roots` — register a new clone root. `path` must be a
   * non-blank absolute path. The server trims a trailing slash. A duplicate
   * path is a `409` with code `clone_root_duplicate`, surfaced as
   * {@link ApiError} so the Settings dialog can show an inline hint.
   */
  createCloneRoot(body: CreateCloneRootRequest): Promise<CloneRoot> {
    return this.request<CloneRoot>('/api/clone-roots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `DELETE /api/clone-roots/{path_b64}` — unregister a clone root
   * (204). The registered path is URL-safe base64-encoded into the path
   * segment so its embedded `/` characters survive routing. Deleting an
   * unknown path is a no-op, so this is idempotent.
   */
  deleteCloneRoot(path: string): Promise<void> {
    return this.requestNoContent(`/api/clone-roots/${encodeBase64Url(path)}`, {
      method: 'DELETE',
    });
  }
}

/**
 * Encode `value` as URL-safe base64 (RFC 4648 §5), no padding. Used to wrap
 * the registered clone-root path in the DELETE path segment without `%2F`
 * escaping its embedded slashes. The implementation is small enough to inline
 * rather than pull in a dependency.
 */
function encodeBase64Url(value: string): string {
  // `btoa` only accepts Latin-1; encode the UTF-8 bytes first, then re-decode
  // each as a Latin-1 code point so `btoa` reads exactly the original bytes.
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
