import { http, HttpResponse, type RequestHandler } from 'msw';
import type {
  CreateCloneRootRequest,
  CloneRoot,
  CloneRootsResponse,
  PullRequestsResponse,
  RepositoriesResponse,
} from '@delta/wire-gen';
import {
  mockAuthorPullRequests,
  mockRepositories,
  mockReviewerPullRequests,
} from './repositoryFixtures';
import type { HandlerContext } from './handlerContext';

/**
 * Decode a URL-safe base64 token used by the clone-root DELETE path segment,
 * mirroring the server-side decoder. Returns `null` for any non-base64url
 * byte or invalid UTF-8. The implementation uses `atob` after re-padding and
 * substituting the URL-safe variants.
 */
function decodeBase64Url(token: string): string | null {
  // Restore the standard base64 alphabet and re-pad to a multiple of 4 so
  // `atob` can parse it.
  const base64 = token.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The repository routes: the Repository and PR tabs, and the clone roots.
 */
export function repositoryHandlers({ store }: HandlerContext): RequestHandler[] {
  return [
    // Registered repositories for the Repository tab. Mirrors the real
    // endpoint's shape; the default list seeds two entries (one
    // origin-deduplicated repo with two clones, one path-keyed single
    // clone) so the picker's clone-expansion + path-key affordance are
    // exercisable.
    http.get('*/api/repositories', () => {
      const responseBody: RepositoriesResponse = {
        repositories: mockRepositories(),
      };
      return HttpResponse.json(responseBody);
    }),

    // Pull requests for the PR tab. Each lens carries its own canned
    // list (the reviewer fixture pairs a clone-having row with a
    // no-clone row, so both a `workdir` start and a `repository` start are
    // exercisable; the author fixture seeds one of the user's own drafts). An unknown lens is a
    // 400, mirroring the server.
    http.get('*/api/prs', ({ request }) => {
      const url = new URL(request.url);
      const lens = url.searchParams.get('lens');
      const pull_requests =
        lens === 'reviewer'
          ? mockReviewerPullRequests()
          : lens === 'author'
            ? mockAuthorPullRequests()
            : null;
      if (pull_requests === null) {
        return HttpResponse.json(
          { error: `unknown lens '${lens ?? ''}'` },
          { status: 400 },
        );
      }
      const responseBody: PullRequestsResponse = {
        gh_available: true,
        pull_requests,
      };
      return HttpResponse.json(responseBody);
    }),

    // Clone roots: list, create, delete. The mock reproduces the real server's
    // contract — newest-first ordering, trailing-slash trim, duplicate-path 409
    // with the stable `clone_root_duplicate` code, and an idempotent delete on
    // an unknown path.
    http.get('*/api/clone-roots', () => {
      const clone_roots = [...store.cloneRoots].sort((a, b) =>
        b.created_at.localeCompare(a.created_at) || a.path.localeCompare(b.path),
      );
      const body: CloneRootsResponse = {
        clone_roots: clone_roots.map((root) => ({ path: root.path })),
      };
      return HttpResponse.json(body);
    }),

    http.post('*/api/clone-roots', async ({ request }) => {
      const payload = (await request.json()) as CreateCloneRootRequest;
      const rawPath = typeof payload?.path === 'string' ? payload.path.trim() : '';
      // Only the bare `/` is exempt from the stripping: it is the one all-slash
      // spelling the contract takes as a deliberate root, while `'//'` and
      // `'///'` strip down to nothing, blank like `''` and `'   '`. Same rule
      // as the server's `create_clone_root`.
      const canonical = rawPath === '/' ? '/' : rawPath.replace(/\/+$/, '');
      if (canonical.length === 0) {
        return HttpResponse.json(
          { error: 'a clone root must have a non-blank `path`' },
          { status: 400 },
        );
      }
      if (!canonical.startsWith('/')) {
        return HttpResponse.json(
          { error: 'a clone root `path` must be absolute (start with `/`)' },
          { status: 400 },
        );
      }
      if (store.cloneRoots.some((r) => r.path === canonical)) {
        return HttpResponse.json(
          { error: `clone root already registered: ${canonical}`, code: 'clone_root_duplicate' },
          { status: 409 },
        );
      }
      store.cloneRoots.push({
        path: canonical,
        // Stored only for the newest-first list ordering; stripped from the wire.
        created_at: new Date().toISOString(),
      });
      const row: CloneRoot = { path: canonical };
      return HttpResponse.json(row, { status: 201 });
    }),

    http.delete('*/api/clone-roots/:path_b64', ({ params }) => {
      const token = String(params.path_b64 ?? '');
      const decoded = decodeBase64Url(token);
      if (decoded === null) {
        return HttpResponse.json(
          { error: 'malformed clone-root path token' },
          { status: 400 },
        );
      }
      // Idempotent: an unknown path is still a 204.
      store.cloneRoots = store.cloneRoots.filter((r) => r.path !== decoded);
      return new HttpResponse(null, { status: 204 });
    }),
  ];
}
