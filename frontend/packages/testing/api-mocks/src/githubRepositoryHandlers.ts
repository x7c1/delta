import { http, HttpResponse, type RequestHandler } from 'msw';
import type {
  GithubRepositoriesResponse,
  GithubRepositoryLookupResponse,
} from '@delta/wire-gen';
import {
  mockGithubRepositories,
  mockLookupOnlyRepository,
} from './githubRepositoryFixtures';
import { isGitHubName } from './repositoryStart';

/**
 * `owner/repo` out of `owner/repo` or a GitHub URL (its scheme and host in any
 * case), the forms the server's lookup reads; `null` for anything else.
 */
function repositorySlug(text: string): string | null {
  const match =
    /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(
      text.trim(),
    );
  return match && isGitHubName(match[1]) && isGitHubName(match[2])
    ? `${match[1]}/${match[2]}`
    : null;
}

/**
 * The Repository tab's GitHub routes: the recent repositories, a search
 * (a case-insensitive substring of the name, or of `owner/name` for
 * `owner/partial`, over the same fixtures), and a lookup by name or URL that
 * also finds `rust-lang/cargo`, outside the account's own. `gh` is always
 * available here; a test that needs it missing overrides the route.
 */
export function githubRepositoryHandlers(): RequestHandler[] {
  return [
    http.get('*/api/github/repositories', () =>
      HttpResponse.json<GithubRepositoriesResponse>({
        gh_available: true,
        repositories: mockGithubRepositories(),
        has_more: false,
      }),
    ),

    http.get('*/api/github/repositories/search', ({ request }) => {
      const text = (new URL(request.url).searchParams.get('q') ?? '').trim();
      if (text.length === 0) {
        return HttpResponse.json(
          { error: 'a repository search needs some text' },
          { status: 400 },
        );
      }
      const needle = text.toLowerCase();
      const repositories = mockGithubRepositories().filter((repository) =>
        needle.includes('/')
          ? `${repository.owner}/${repository.name}`.toLowerCase().startsWith(needle)
          : repository.name.toLowerCase().includes(needle),
      );
      return HttpResponse.json<GithubRepositoriesResponse>({
        gh_available: true,
        repositories,
        has_more: false,
      });
    }),

    http.get('*/api/github/repositories/lookup', ({ request }) => {
      const text = new URL(request.url).searchParams.get('repository') ?? '';
      const slug = repositorySlug(text);
      if (slug === null) {
        return HttpResponse.json(
          { error: `invalid repository reference: ${text}` },
          { status: 400 },
        );
      }
      const repository = [
        ...mockGithubRepositories(),
        mockLookupOnlyRepository(),
      ].find(
        (candidate) =>
          `${candidate.owner}/${candidate.name}`.toLowerCase() ===
          slug.toLowerCase(),
      );
      if (repository === undefined) {
        return HttpResponse.json(
          {
            error: `${slug} was not found on GitHub, or this account cannot see it`,
            code: 'github_repository_not_found',
          },
          { status: 404 },
        );
      }
      return HttpResponse.json<GithubRepositoryLookupResponse>({
        gh_available: true,
        repository,
      });
    }),
  ];
}
