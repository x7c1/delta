/**
 * The Repository tab's repositories from GitHub, below the ones Delta knows:
 * fetched in the background, filtered and searched as the person types, looked
 * up when a repository is pasted, and picked to start a session without a
 * clone.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse, delay } from 'msw';
import { setupServer } from 'msw/node';
import { createHandlers } from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { GithubRepositoriesResponse } from '@delta/wire-gen';
import { ApiProvider } from '../../../data/apiContext';
import {
  DEFAULT_NEW_SESSION_WORKDIR_SOURCE,
  useComposerStore,
} from '../../../store/composerStore';
import {
  GITHUB_SEARCH_DEBOUNCE_MS,
  looksLikeRepositoryReference,
} from './githubRepositoryRows';
import { RepositoryTab } from './RepositoryTab';

const server = setupServer(...createHandlers());

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** Every GitHub search and lookup the tab asks for, by its query string. */
function recordGithubRequests(): { searches: string[]; lookups: string[] } {
  const recorded = { searches: [] as string[], lookups: [] as string[] };
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url);
    if (url.pathname === '/api/github/repositories/search') {
      recorded.searches.push(url.searchParams.get('q') ?? '');
    } else if (url.pathname === '/api/github/repositories/lookup') {
      recorded.lookups.push(url.searchParams.get('repository') ?? '');
    }
  });
  return recorded;
}

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={new ApiClient({ baseUrl: 'http://localhost' })}>
        <RepositoryTab />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

function knownNames(): string[] {
  return screen
    .queryAllByTestId('repository-tab-repo-row')
    .map((row) => row.querySelector('div > div')?.textContent ?? '');
}

function githubNames(): string[] {
  return screen
    .queryAllByTestId('repository-tab-github-row')
    .map((row) => row.querySelector('div > div')?.textContent ?? '');
}

function searchField(): HTMLElement {
  return screen.getByTestId('repository-tab-search');
}

describe('RepositoryTab: repositories on GitHub', () => {
  beforeEach(() => {
    server.events.removeAllListeners();
    useComposerStore.setState({
      newSessionWorkdir: null,
      newSessionWorkdirSource: DEFAULT_NEW_SESSION_WORKDIR_SOURCE,
      newSessionRepository: null,
      newSessionWorktreeEnabled: false,
      newSessionWorktreeStartPoint: { kind: 'head' },
      newSessionTab: 'repository',
    });
  });

  it('shows the known repositories at once and appends the recent ones from GitHub without duplicates', async () => {
    // GitHub is slow; what Delta knows does not wait for it. GitHub answers
    // only once the known repositories are on screen, so the order holds
    // however long either takes.
    let answerGithub!: () => void;
    const githubAnswers = new Promise<void>((resolve) => {
      answerGithub = resolve;
    });
    server.use(
      http.get('*/api/github/repositories', async () => {
        await githubAnswers;
        return HttpResponse.json<GithubRepositoriesResponse>({
          gh_available: true,
          has_more: false,
          repositories: [
            {
              owner: 'x7c1',
              name: 'Delta',
              disk_usage_kb: 1,
              pushed_at: null,
              default_branch: 'main',
              has_local_clone: true,
            },
            {
              owner: 'x7c1',
              name: 'notes',
              disk_usage_kb: 1,
              pushed_at: null,
              default_branch: 'main',
              has_local_clone: false,
            },
          ],
        });
      }),
    );
    renderTab();

    await screen.findByTestId('repository-tab-repos');
    expect(knownNames()).toEqual(['x7c1/delta', 'website']);
    expect(screen.getByText('Loading repositories from GitHub…')).toBeInTheDocument();
    expect(githubNames()).toEqual([]);

    answerGithub();
    await waitFor(() => expect(githubNames()).toEqual(['x7c1/notes']));
    expect(knownNames()).toEqual(['x7c1/delta', 'website']);
  });

  it('filters at once as text is typed, and searches GitHub once typing has stopped for 300 ms', async () => {
    const recorded = recordGithubRequests();
    renderTab();
    await waitFor(() => expect(githubNames()).toContain('x7c1/big'));

    fireEvent.change(searchField(), { target: { value: 'no' } });

    // Filtered at once, both lists, before GitHub is asked anything.
    expect(knownNames()).toEqual([]);
    expect(githubNames()).toEqual(['x7c1/notes']);
    await new Promise((resolve) => setTimeout(resolve, GITHUB_SEARCH_DEBOUNCE_MS / 2));
    expect(recorded.searches).toEqual([]);

    // Typing on restarts the wait: only the settled text is searched for.
    fireEvent.change(searchField(), { target: { value: 'not' } });
    await waitFor(() => expect(recorded.searches).toEqual(['not']));
    await waitFor(() => expect(githubNames()).toEqual(['x7c1/notes']));
  });

  it('shows what a search found that the recent list does not have', async () => {
    server.use(
      http.get('*/api/github/repositories/search', () =>
        HttpResponse.json<GithubRepositoriesResponse>({
          gh_available: true,
          has_more: true,
          repositories: [
            {
              owner: 'acme',
              name: 'notebook',
              disk_usage_kb: 1,
              pushed_at: null,
              default_branch: 'main',
              has_local_clone: false,
            },
          ],
        }),
      ),
    );
    renderTab();
    await waitFor(() => expect(githubNames()).toContain('x7c1/notes'));

    fireEvent.change(searchField(), { target: { value: 'note' } });

    await waitFor(() =>
      expect(githubNames()).toEqual(['acme/notebook', 'x7c1/notes']),
    );
    expect(screen.getByTestId('repository-tab-github-more')).toHaveTextContent(
      'Type more of the name',
    );
  });

  it('looks a pasted GitHub URL up and offers the repository', async () => {
    const recorded = recordGithubRequests();
    renderTab();
    await screen.findByTestId('repository-tab-repos');

    const url = 'https://github.com/rust-lang/cargo/pull/12';
    fireEvent.paste(searchField(), {
      clipboardData: { getData: () => url },
    });
    fireEvent.change(searchField(), { target: { value: url } });

    await waitFor(() => expect(githubNames()).toEqual(['rust-lang/cargo']));
    expect(recorded.lookups).toEqual([url]);
    expect(recorded.searches).toEqual([]);
  });

  it('says a pasted repository GitHub does not show was not found, and suggests checking gh', async () => {
    renderTab();
    await screen.findByTestId('repository-tab-repos');

    fireEvent.paste(searchField(), {
      clipboardData: { getData: () => 'x7c1/missing' },
    });
    fireEvent.change(searchField(), { target: { value: 'x7c1/missing' } });

    const notFound = await screen.findByTestId('repository-tab-github-not-found');
    expect(notFound).toHaveTextContent('x7c1/missing was not found on GitHub');
    expect(notFound).toHaveTextContent('gh auth status');
  });

  it('does not let a repository with no default branch be picked, and says why', async () => {
    renderTab();
    await waitFor(() => expect(githubNames()).toContain('x7c1/empty'));

    const row = screen
      .getAllByTestId('repository-tab-github-row')
      .find((candidate) => candidate.textContent?.includes('x7c1/empty'))!;
    expect(row).toBeDisabled();
    expect(row).toHaveTextContent('No commits yet');
    fireEvent.click(row);
    expect(useComposerStore.getState().newSessionRepository).toBeNull();
  });

  it('lets a repository whose name begins with a dot be picked', async () => {
    server.use(
      http.get('*/api/github/repositories', () =>
        HttpResponse.json({
          gh_available: true,
          has_more: false,
          repositories: [
            {
              owner: 'x7c1',
              name: '.github',
              disk_usage_kb: 12,
              pushed_at: '2026-12-01T00:00:00Z',
              default_branch: 'main',
              has_local_clone: false,
            },
          ],
        } satisfies GithubRepositoriesResponse),
      ),
    );
    renderTab();
    // The known repositories' default clone is picked first; the GitHub pick
    // replaces it.
    await waitFor(() =>
      expect(useComposerStore.getState().newSessionWorkdir).toBe(
        '/home/dev/projects/delta',
      ),
    );
    await waitFor(() => expect(githubNames()).toEqual(['x7c1/.github']));

    const [row] = screen.getAllByTestId('repository-tab-github-row');
    expect(row).toBeEnabled();
    fireEvent.click(row);
    expect(useComposerStore.getState().newSessionRepository).toEqual({
      repository: { owner: 'x7c1', name: '.github' },
      diskUsageKb: 12,
    });
  });

  it('does not let a repository whose name the server refuses be picked, and says why', async () => {
    server.use(
      http.get('*/api/github/repositories', () =>
        HttpResponse.json({
          gh_available: true,
          has_more: false,
          repositories: [
            {
              owner: 'x7c1',
              name: '-dash',
              disk_usage_kb: 12,
              pushed_at: '2026-12-01T00:00:00Z',
              default_branch: 'main',
              has_local_clone: false,
            },
          ],
        } satisfies GithubRepositoriesResponse),
      ),
    );
    renderTab();
    await waitFor(() => expect(githubNames()).toEqual(['x7c1/-dash']));

    const [row] = screen.getAllByTestId('repository-tab-github-row');
    expect(row).toBeDisabled();
    expect(row).toHaveTextContent('name begins with a hyphen');
    fireEvent.click(row);
    expect(useComposerStore.getState().newSessionRepository).toBeNull();
  });

  it.each([
    {
      state: 'failed',
      route: () => HttpResponse.json({ error: 'boom' }, { status: 500 }),
      reason: 'could not load the repositories it knows',
    },
    {
      state: 'not loaded',
      route: async () => {
        await delay('infinite');
        return HttpResponse.json({ repositories: [] });
      },
      reason: 'wait for the repositories Delta knows to load',
    },
  ])(
    'does not start a GitHub row Delta has a clone of in the repository while the known list has $state',
    async ({ route, reason }) => {
      server.use(
        http.get('*/api/repositories', route),
        http.get('*/api/github/repositories', () =>
          HttpResponse.json({
            gh_available: true,
            has_more: false,
            repositories: [
              {
                owner: 'x7c1',
                name: 'delta',
                disk_usage_kb: 12,
                pushed_at: '2026-12-01T00:00:00Z',
                default_branch: 'main',
                has_local_clone: true,
              },
              {
                owner: 'x7c1',
                name: 'notes',
                disk_usage_kb: 12,
                pushed_at: '2026-12-01T00:00:00Z',
                default_branch: 'main',
                has_local_clone: false,
              },
            ],
          } satisfies GithubRepositoriesResponse),
        ),
      );
      renderTab();
      await waitFor(() =>
        expect(githubNames()).toEqual(['x7c1/delta', 'x7c1/notes']),
      );

      const [withClone, withoutClone] = screen.getAllByTestId(
        'repository-tab-github-row',
      );
      expect(withClone).toBeDisabled();
      expect(withClone).toHaveTextContent(reason);
      fireEvent.click(withClone);
      expect(useComposerStore.getState().newSessionRepository).toBeNull();

      // A repository Delta has no clone of starts in the repository.
      expect(withoutClone).toBeEnabled();
      fireEvent.click(withoutClone);
      expect(useComposerStore.getState().newSessionRepository?.repository).toEqual({
        owner: 'x7c1',
        name: 'notes',
      });
    },
  );

  it('picks a repository without a clone in place of a directory', async () => {
    renderTab();
    await waitFor(() =>
      expect(useComposerStore.getState().newSessionWorkdir).toBe(
        '/home/dev/projects/delta',
      ),
    );
    await waitFor(() => expect(githubNames()).toContain('x7c1/big'));

    const row = screen
      .getAllByTestId('repository-tab-github-row')
      .find((candidate) => candidate.textContent?.includes('x7c1/big'))!;
    fireEvent.click(row);

    const state = useComposerStore.getState();
    expect(state.newSessionRepository).toEqual({
      repository: { owner: 'x7c1', name: 'big' },
      diskUsageKb: 1_887_437,
    });
    expect(state.newSessionWorkdir).toBeNull();
    expect(row).toHaveAttribute('aria-pressed', 'true');
    // The known repository's clone list goes with its pick.
    expect(screen.queryByTestId('repository-tab-clones')).toBeNull();

    // Picking a known repository again goes back to its clone.
    fireEvent.click(screen.getAllByTestId('repository-tab-repo-row')[0]);
    await waitFor(() =>
      expect(useComposerStore.getState().newSessionWorkdir).toBe(
        '/home/dev/projects/delta',
      ),
    );
    expect(useComposerStore.getState().newSessionRepository).toBeNull();
  });

  it('keeps no size for a repository Delta already has a clone of, since nothing is cloned', async () => {
    server.use(
      http.get('*/api/github/repositories', () =>
        HttpResponse.json<GithubRepositoriesResponse>({
          gh_available: true,
          has_more: false,
          repositories: [
            {
              owner: 'x7c1',
              name: 'cached',
              disk_usage_kb: 1_887_437,
              pushed_at: null,
              default_branch: 'main',
              has_local_clone: true,
            },
          ],
        }),
      ),
    );
    renderTab();
    // The known repository's clone is picked first; the pick replaces it.
    await waitFor(() =>
      expect(useComposerStore.getState().newSessionWorkdir).toBe(
        '/home/dev/projects/delta',
      ),
    );
    await waitFor(() => expect(githubNames()).toEqual(['x7c1/cached']));

    fireEvent.click(screen.getAllByTestId('repository-tab-github-row')[0]);

    expect(useComposerStore.getState().newSessionRepository).toEqual({
      repository: { owner: 'x7c1', name: 'cached' },
      diskUsageKb: null,
    });
  });

  it('does not take a repository a PR pick started in for a pick of its own', async () => {
    useComposerStore.setState({
      newSessionRepository: {
        repository: { owner: 'x7c1', name: 'big' },
        diskUsageKb: 1_887_437,
      },
      newSessionWorkdirSource: {
        kind: 'pr',
        url: 'https://github.com/x7c1/big/pull/1',
        number: 1,
        repo_owner: 'x7c1',
        repo_name: 'big',
        head_ref: 'feature',
      },
    });
    renderTab();
    await waitFor(() => expect(githubNames()).toContain('x7c1/big'));

    const row = screen
      .getAllByTestId('repository-tab-github-row')
      .find((candidate) => candidate.textContent?.includes('x7c1/big'))!;
    expect(row).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows how to fix a missing gh, with the Directory tab, and keeps the known repositories', async () => {
    server.use(
      http.get('*/api/github/repositories', () =>
        HttpResponse.json<GithubRepositoriesResponse>({
          gh_available: false,
          has_more: false,
          repositories: [],
        }),
      ),
    );
    renderTab();

    const hint = await screen.findByTestId('repository-tab-gh-unavailable');
    expect(hint).toHaveTextContent(
      'Install gh and run gh auth login, then check again.',
    );
    expect(hint.textContent).not.toMatch(/restart/i);
    expect(knownNames()).toEqual(['x7c1/delta', 'website']);
    fireEvent.click(within(hint).getByRole('button', { name: 'Directory tab' }));
    expect(useComposerStore.getState().newSessionTab).toBe('directory');
  });

  it('asks again whether gh is there when Check again is pressed', async () => {
    let available = false;
    server.use(
      http.get('*/api/github/repositories', () =>
        HttpResponse.json<GithubRepositoriesResponse>({
          gh_available: available,
          has_more: false,
          repositories: available
            ? [
                {
                  owner: 'x7c1',
                  name: 'notes',
                  disk_usage_kb: 12,
                  pushed_at: '2026-12-01T00:00:00Z',
                  default_branch: 'main',
                  has_local_clone: false,
                },
              ]
            : [],
        }),
      ),
    );
    renderTab();

    const hint = await screen.findByTestId('repository-tab-gh-unavailable');
    available = true;
    fireEvent.click(within(hint).getByRole('button', { name: 'Check again' }));

    await waitFor(() => expect(githubNames()).toEqual(['x7c1/notes']));
    expect(screen.queryByTestId('repository-tab-gh-unavailable')).toBeNull();
  });

  it('shows a failure in place and keeps the known repositories', async () => {
    server.use(
      http.get('*/api/github/repositories', () =>
        HttpResponse.json({ error: 'gh: HTTP 502' }, { status: 500 }),
      ),
    );
    renderTab();

    expect(
      await screen.findByTestId('repository-tab-github-error'),
    ).toHaveTextContent('Could not load repositories from GitHub');
    expect(knownNames()).toEqual(['x7c1/delta', 'website']);
  });

  it('asks GitHub again when Retry is pressed after a failure', async () => {
    let failing = true;
    server.use(
      http.get('*/api/github/repositories', () =>
        failing
          ? HttpResponse.json({ error: 'gh: HTTP 502' }, { status: 500 })
          : HttpResponse.json({
              gh_available: true,
              has_more: false,
              repositories: [
                {
                  owner: 'x7c1',
                  name: 'notes',
                  disk_usage_kb: 12,
                  pushed_at: '2026-12-01T00:00:00Z',
                  default_branch: 'main',
                  has_local_clone: false,
                },
              ],
            } satisfies GithubRepositoriesResponse),
      ),
    );
    renderTab();

    const error = await screen.findByTestId('repository-tab-github-error');
    failing = false;
    fireEvent.click(within(error).getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(githubNames()).toEqual(['x7c1/notes']));
    expect(screen.queryByTestId('repository-tab-github-error')).toBeNull();
  });
});

describe('looksLikeRepositoryReference', () => {
  it('takes the forms the server looks up, a trailing path only after the host, and names the server takes', () => {
    for (const text of [
      'x7c1/delta',
      ' x7c1/delta.git ',
      'https://github.com/x7c1/delta',
      'https://github.com/x7c1/delta/pull/12',
      'github.com/x7c1/delta/',
      'https://www.github.com/x7c1/delta?tab=readme',
      'x7c1/delta#readme',
      'x7c1/my.repo_1-x',
      'x7c1/.github',
      'https://github.com/x7c1/.github',
      'HTTPS://GitHub.com/x7c1/delta',
      'https://WWW.github.com/x7c1/delta',
    ]) {
      expect(looksLikeRepositoryReference(text), text).toBe(true);
    }
    for (const text of [
      'delta',
      'x7c1/delta/pull/12',
      'x7c1/delta/',
      'https://gitlab.com/x7c1/delta',
      'https://github.com/x7c1',
      'x7c1/..',
      '-x/delta',
      'x7c1/.git',
      'x7c1/delta#a/b',
    ]) {
      expect(looksLikeRepositoryReference(text), text).toBe(false);
    }
  });
});
