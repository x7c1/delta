import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createHandlers } from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import { ApiProvider } from '../../../data/apiContext';
import {
  DEFAULT_NEW_SESSION_WORKDIR_SOURCE,
  useComposerStore,
} from '../../../store/composerStore';
import { useLaunchTrustStore } from '../../launch-trust/launchTrustStore';
import { useSettingsStore } from '../../../store/settingsStore';
import { Composer } from '../../composer/Composer';
import { ProviderTabs } from '../../composer/ProviderTabs';
import { PRTab } from './PRTab';

const server = setupServer(...createHandlers());

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <PRTab />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('PRTab', () => {
  beforeEach(() => {
    useComposerStore.setState({
      newSessionWorkdir: null,
      newSessionRepository: null,
      newSessionWorkdirSource: DEFAULT_NEW_SESSION_WORKDIR_SOURCE,
      newSessionWorktreeEnabled: false,
      newSessionWorktreeStartPoint: { kind: 'head' },
    });
  });

  it('renders both lenses with the seeded mock data', async () => {
    renderTab();
    // The reviewer lens seeds two PRs (one with a local clone, one
    // without); the author lens seeds one (a draft on x7c1/delta).
    expect(await screen.findByTestId('pr-tab-reviewer')).toBeInTheDocument();
    expect(screen.getByTestId('pr-tab-author')).toBeInTheDocument();
    expect(
      screen.getByText('feat: add Repository tab to the new-session screen'),
    ).toBeInTheDocument();
    expect(screen.getByText('wip: my own draft')).toBeInTheDocument();
  });

  it('clicking a row whose repo has a local clone pre-fills the composer', async () => {
    renderTab();
    // Wait for the row whose title matches the clone-having PR fixture.
    const cloneRow = await screen.findByTitle(
      'https://github.com/x7c1/delta/pull/174',
    );
    fireEvent.click(cloneRow);

    await waitFor(() => {
      const state = useComposerStore.getState();
      expect(state.newSessionWorkdir).toBe('/home/dev/projects/delta');
      expect(state.newSessionWorktreeEnabled).toBe(true);
      expect(state.newSessionWorktreeStartPoint).toEqual({
        kind: 'use_remote_branch',
        name: 'feat/repo-tab',
      });
      // The pick records its provenance, which is what locks the worktree UI
      // to the PR's head branch and highlights the row.
      expect(state.newSessionWorkdirSource).toEqual({
        kind: 'pr',
        url: 'https://github.com/x7c1/delta/pull/174',
        number: 174,
        repo_owner: 'x7c1',
        repo_name: 'delta',
        head_ref: 'feat/repo-tab',
      });
    });
  });

  it('shows a row whose repo has no local clone like any other, and picking it starts in the repository', async () => {
    renderTab();
    // The "x7c1/other" fixture has `has_local_clone: false`. Nothing marks it:
    // no "No local clone" hint, no clone-root panel, no de-emphasis.
    await screen.findByTestId('pr-tab-reviewer');
    const rows = await screen.findAllByTestId('pr-tab-row');
    const noClone = rows.find(
      (row) => row.getAttribute('data-has-local-clone') === 'false',
    )!;
    const withClone = rows.find(
      (row) => row.getAttribute('data-has-local-clone') === 'true',
    )!;
    expect(noClone).toHaveAttribute('title', 'https://github.com/x7c1/other/pull/9');
    expect(screen.queryByText(/No local clone/)).toBeNull();
    expect(noClone).not.toHaveAttribute('aria-expanded');
    expect(noClone.className).toBe(withClone.className);

    fireEvent.click(noClone);

    // Picking it is a pick like any other: the composer starts in the
    // repository itself (Delta clones it first), on the PR's head branch.
    expect(screen.queryByTestId('pr-tab-clone-panel')).toBeNull();
    await waitFor(() => {
      const state = useComposerStore.getState();
      expect(state.newSessionWorkdir).toBeNull();
      expect(state.newSessionRepository).toEqual({
        repository: { owner: 'x7c1', name: 'other' },
        diskUsageKb: 1_887_436,
      });
      expect(state.newSessionWorktreeEnabled).toBe(true);
      expect(state.newSessionWorktreeStartPoint).toEqual({
        kind: 'use_remote_branch',
        name: 'fix/obscure',
      });
      expect(state.newSessionWorkdirSource).toMatchObject({
        kind: 'pr',
        number: 9,
        url: 'https://github.com/x7c1/other/pull/9',
      });
    });
    expect(noClone).toHaveAttribute('data-selected', 'true');
  });

  it('starts in the repository when the PR list claims a clone the repository list cannot find', async () => {
    // `has_local_clone` and the repository list are two reads; between them
    // the clone can go away. The pick then starts in the repository rather
    // than in a directory nobody can resolve.
    server.use(
      http.get('*/api/prs', () =>
        HttpResponse.json({
          gh_available: true,
          pull_requests: [
            {
              ...prFixture({
                number: 7,
                repo_owner: 'acme',
                repo_name: 'widgets',
                updated_at: '2026-06-24T10:00:00Z',
              }),
              has_local_clone: true,
              repo_disk_usage_kb: 2048,
            },
          ],
        }),
      ),
      http.get('*/api/repositories', () =>
        HttpResponse.json({ repositories: [] }),
      ),
    );
    renderTab();

    const [row] = await screen.findAllByTestId('pr-tab-row');
    fireEvent.click(row!);

    await waitFor(() => {
      const state = useComposerStore.getState();
      expect(state.newSessionWorkdir).toBeNull();
      expect(state.newSessionRepository).toEqual({
        repository: { owner: 'acme', name: 'widgets' },
        diskUsageKb: 2048,
      });
      expect(state.newSessionWorktreeStartPoint).toEqual({
        kind: 'use_remote_branch',
        name: 'feat/7',
      });
    });
  });

  it('offers no row before the repository list arrives, so a row with a clone cannot start in the repository', async () => {
    let release!: () => void;
    const arrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get('*/api/repositories', async () => {
        await arrived;
        return HttpResponse.json({ repositories: [] });
      }),
    );
    renderTab();

    expect(await screen.findByText('Loading pull requests…')).toBeInTheDocument();
    // The PR lists answer at once; the rows still wait for the repositories.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByTestId('pr-tab-row')).toBeNull();

    release();
    expect((await screen.findAllByTestId('pr-tab-row')).length).toBeGreaterThan(0);
  });

  it('shows the "run gh auth login" hint when gh is unavailable', async () => {
    // Override the default mock with the unauthenticated branch:
    // gh_available=false, empty list. The PR tab still mounts and
    // renders the inline hint rather than a generic error.
    server.use(
      http.get('*/api/prs', () =>
        HttpResponse.json({ gh_available: false, pull_requests: [] }),
      ),
    );
    renderTab();
    expect(
      await screen.findByTestId('pr-tab-gh-unavailable'),
    ).toHaveTextContent('gh auth login');
  });

  it('renders a divider above the first row of each repo group, but not above the very first row in a section', async () => {
    // Three reviewer PRs across two repos (two in `acme/widgets`,
    // one in `acme/zeta`) so a section contains both an intra-repo
    // boundary (no divider) and an inter-repo boundary (divider).
    // The author lens stays at one PR so the second section can
    // also verify "first row of a section gets no divider above".
    server.use(
      http.get('*/api/prs', ({ request }) => {
        const lens = new URL(request.url).searchParams.get('lens');
        if (lens === 'reviewer') {
          return HttpResponse.json({
            gh_available: true,
            pull_requests: [
              prFixture({
                number: 1,
                repo_owner: 'acme',
                repo_name: 'widgets',
                updated_at: '2026-06-24T10:00:00Z',
              }),
              prFixture({
                number: 2,
                repo_owner: 'acme',
                repo_name: 'widgets',
                updated_at: '2026-06-23T10:00:00Z',
              }),
              prFixture({
                number: 3,
                repo_owner: 'acme',
                repo_name: 'zeta',
                updated_at: '2026-06-22T10:00:00Z',
              }),
            ],
          });
        }
        return HttpResponse.json({
          gh_available: true,
          pull_requests: [
            prFixture({
              number: 100,
              repo_owner: 'acme',
              repo_name: 'widgets',
              updated_at: '2026-06-21T10:00:00Z',
            }),
          ],
        });
      }),
    );
    renderTab();

    const reviewerSection = await screen.findByTestId('pr-tab-reviewer');
    const authorSection = await screen.findByTestId('pr-tab-author');

    // Reviewer section: 3 rows, exactly 1 divider — between the two
    // `acme/widgets` rows and the lone `acme/zeta` row. No divider
    // sits above the very first row.
    const reviewerDividers = reviewerSection.querySelectorAll(
      '[data-testid="pr-tab-repo-divider"]',
    );
    expect(reviewerDividers).toHaveLength(1);
    // Author section: 1 row, no divider above it.
    const authorDividers = authorSection.querySelectorAll(
      '[data-testid="pr-tab-repo-divider"]',
    );
    expect(authorDividers).toHaveLength(0);

    // The first item of the reviewer `<ul>` is a row, not a divider.
    const reviewerList = reviewerSection.querySelector('ul');
    expect(reviewerList).not.toBeNull();
    expect(reviewerList!.firstElementChild?.getAttribute('data-testid')).not.toBe(
      'pr-tab-repo-divider',
    );
  });

  it('highlights only the clicked row, and moves the highlight to the next row clicked', async () => {
    // Initial state: no row carries the selected styling — covers the
    // "fresh tab open, no pick yet" baseline. Then click a clickable PR
    // and assert that the indigo highlight lands on exactly that row.
    // Finally click the row without a local clone and assert the highlight
    // moves to it: every row is a pick.
    renderTab();
    await screen.findByTestId('pr-tab-reviewer');
    let rows = await screen.findAllByTestId('pr-tab-row');
    for (const row of rows) {
      expect(row).toHaveAttribute('data-selected', 'false');
      expect(row.className).not.toMatch(/bg-accent\/10/);
      expect(row.className).not.toMatch(/ring-accent-disabled/);
    }

    const clickable = rows.find(
      (row) => row.getAttribute('data-has-local-clone') === 'true',
    );
    const otherRow = rows.find(
      (row) => row.getAttribute('data-has-local-clone') === 'false',
    );
    expect(clickable).toBeDefined();
    expect(otherRow).toBeDefined();

    fireEvent.click(clickable!);
    await waitFor(() => {
      expect(useComposerStore.getState().newSessionWorkdirSource).toMatchObject({
        kind: 'pr',
        url: 'https://github.com/x7c1/delta/pull/174',
      });
    });

    rows = await screen.findAllByTestId('pr-tab-row');
    const picked = rows.find(
      (row) => row.getAttribute('data-has-local-clone') === 'true',
    )!;
    const others = rows.filter((row) => row !== picked);
    expect(picked).toHaveAttribute('data-selected', 'true');
    expect(picked.className).toMatch(/bg-accent\/10/);
    expect(picked.className).toMatch(/ring-accent-disabled/);
    for (const row of others) {
      expect(row).toHaveAttribute('data-selected', 'false');
    }

    fireEvent.click(otherRow!);
    await waitFor(() => {
      expect(otherRow).toHaveAttribute('data-selected', 'true');
    });
    expect(picked).toHaveAttribute('data-selected', 'false');
  });

  it('drops the highlight when a directory pick replaces the PR provenance', async () => {
    // The highlight reads the workdir's provenance, so a Repository / Directory
    // pick (which stamps `directory`) takes it with it — no row is left
    // claiming to be the active pick while the session starts somewhere else.
    renderTab();
    await screen.findByTestId('pr-tab-reviewer');
    const clickable = (await screen.findAllByTestId('pr-tab-row')).find(
      (row) => row.getAttribute('data-has-local-clone') === 'true',
    );
    fireEvent.click(clickable!);
    await waitFor(() => {
      expect(
        screen.getByTitle('https://github.com/x7c1/delta/pull/174'),
      ).toHaveAttribute('data-selected', 'true');
    });

    act(() => {
      useComposerStore
        .getState()
        .setNewSessionWorkdir('/home/dev/projects/other');
    });

    for (const row of await screen.findAllByTestId('pr-tab-row')) {
      expect(row).toHaveAttribute('data-selected', 'false');
    }
  });

  it('renders every repo label with the same class — no font-weight conditional left over', async () => {
    // The reviewer lens default fixture is two PRs across two repos
    // (`x7c1/delta`, `x7c1/other`), which exercises both the first-of-
    // group and the second-of-group code paths from the prior design.
    // After the divider rework both labels must share one class.
    renderTab();
    await screen.findByTestId('pr-tab-reviewer');
    const rows = await screen.findAllByTestId('pr-tab-row');
    expect(rows.length).toBeGreaterThanOrEqual(2);
    // The repo label is the row's first inner `<span>` carrying the
    // `font-mono` class. All such labels must share an identical class
    // string — the prior `font-semibold text-fg` first-row bump
    // would surface as a class divergence here.
    const labelClasses = rows.map((row) => {
      const label = row.querySelector('span.font-mono');
      return label?.getAttribute('class') ?? '';
    });
    expect(new Set(labelClasses).size).toBe(1);
    // And the surviving class must NOT contain `font-semibold` — the
    // single uniform style is the same `text-fg` weight the
    // Repository tab's clickable rows use, so the two tabs read
    // consistently. The divider supplies the grouping structure.
    expect(labelClasses[0]).not.toMatch(/font-semibold/);
    expect(labelClasses[0]).toMatch(/text-fg/);
  });
});

describe('PRTab → new-session send (provider threading)', () => {
  beforeEach(() => {
    // A fresh compose: no pick, Claude default provider, and unseeded so the
    // selector seeds from the persisted default set below.
    useComposerStore.setState({
      newSessionWorkdir: null,
      newSessionRepository: null,
      newSessionWorkdirSource: DEFAULT_NEW_SESSION_WORKDIR_SOURCE,
      newSessionWorktreeEnabled: false,
      newSessionWorktreeStartPoint: { kind: 'head' },
      newSessionProvider: 'claude',
      newSessionProviderSeeded: false,
    });
    useSettingsStore.setState({ defaultProvider: 'claude' });
  });

  /**
   * Render the pieces TranscriptPane composes for a new session started from
   * the PR tab — the provider selector, the PR list, and the composer — over
   * the shared composer store, and capture the body of the `POST /api/sends`
   * the composer fires. This exercises the real PR-origin path: a PR click
   * pre-fills the worktree/workdir, the selector sets the provider, and the
   * composer assembles the send from that store state.
   */
  function renderPrFlowAndCaptureSend(): { read: () => unknown } {
    let captured: unknown;
    server.use(
      http.post('*/api/sends', async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json(
          {
            send: {
              id: 0,
              session_id: '',
              thread_id: 0,
              semantic_parent_uuid: null,
              text: 'irrelevant',
              locator_quote: null,
              status: 'dispatched',
              matched_uuid: null,
              created_at: '2026-01-01T00:00:00Z',
            },
          },
          { status: 201 },
        );
      }),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const client = new ApiClient({ baseUrl: 'http://localhost' });
    render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <ProviderTabs />
          <PRTab />
          <Composer mode={{ kind: 'new-session' }} />
        </ApiProvider>
      </QueryClientProvider>,
    );
    return { read: () => captured };
  }

  it('starting from a selected PR with Codex chosen sends provider "codex" with the PR worktree', async () => {
    const { read } = renderPrFlowAndCaptureSend();

    // Pick the PR whose repo has a local clone: this pre-fills the workdir and
    // a `use_remote_branch` worktree keyed to the PR's head branch.
    fireEvent.click(
      await screen.findByTitle('https://github.com/x7c1/delta/pull/174'),
    );
    await waitFor(() =>
      expect(useComposerStore.getState().newSessionWorktreeEnabled).toBe(true),
    );

    // Choose Codex in the provider selector (the top-level axis of the flow).
    fireEvent.click(
      within(screen.getByTestId('provider-option-codex')).getByRole('radio'),
    );

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'resume this PR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(read()).toEqual({
        new_session: true,
        text: 'resume this PR',
        workdir: '/home/dev/projects/delta',
        worktree: {
          start_point: { kind: 'use_remote_branch', name: 'feat/repo-tab' },
        },
        provider: 'codex',
        // The picked PR's number rides the same body, so the spawned
        // session's card can name the PR it was opened from.
        pull_request_number: 174,
      });
    });
  });

  it('starting from a selected PR on the Claude default omits provider but keeps the PR worktree', async () => {
    // Claude stays byte-identical to today's PR-origin send: the worktree is
    // present, but `provider` is omitted (the backend defaults it to Claude).
    const { read } = renderPrFlowAndCaptureSend();

    fireEvent.click(
      await screen.findByTitle('https://github.com/x7c1/delta/pull/174'),
    );
    await waitFor(() =>
      expect(useComposerStore.getState().newSessionWorktreeEnabled).toBe(true),
    );

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'resume this PR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(read()).toEqual({
        new_session: true,
        text: 'resume this PR',
        workdir: '/home/dev/projects/delta',
        worktree: {
          start_point: { kind: 'use_remote_branch', name: 'feat/repo-tab' },
        },
        pull_request_number: 174,
      });
    });
  });

  /** The untrusted answer the launch-trust check gives for `x7c1/other`. */
  function answerUntrusted(): { checked: () => unknown[] } {
    const checked: unknown[] = [];
    server.use(
      http.post('*/api/launch-trust', async ({ request }) => {
        checked.push(await request.json());
        return HttpResponse.json({
          needs_confirmation: true,
          repository_untrusted: true,
          commit: null,
          agent_config_changes: [],
        });
      }),
    );
    return { checked: () => checked };
  }

  /** Pick the reviewer row without a local clone and press Send. */
  async function sendFromTheRowWithoutAClone(text: string): Promise<void> {
    fireEvent.click(
      await screen.findByTitle('https://github.com/x7c1/other/pull/9'),
    );
    await waitFor(() =>
      expect(useComposerStore.getState().newSessionRepository).not.toBeNull(),
    );
    fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  }

  it('starting from a row without a local clone asks about the repository, then sends it on the head branch with the PR', async () => {
    useLaunchTrustStore.setState({ pending: null });
    const { checked } = answerUntrusted();
    const { read } = renderPrFlowAndCaptureSend();

    await sendFromTheRowWithoutAClone('review this PR');

    // The question is asked about the repository, before anything is sent.
    await waitFor(() =>
      expect(useLaunchTrustStore.getState().pending).not.toBeNull(),
    );
    expect(checked()).toEqual([
      {
        repository: { owner: 'x7c1', name: 'other' },
        start_point: { kind: 'use_remote_branch', name: 'fix/obscure' },
        provider: 'claude',
      },
    ]);
    expect(read()).toBeUndefined();

    act(() => useLaunchTrustStore.getState().answer(true));

    await waitFor(() => {
      expect(read()).toEqual({
        new_session: true,
        text: 'review this PR',
        repository: { owner: 'x7c1', name: 'other' },
        repository_trust_confirmed: true,
        worktree: {
          start_point: { kind: 'use_remote_branch', name: 'fix/obscure' },
        },
        pull_request_number: 9,
      });
    });
  });

  it('starting from a row without a local clone sends nothing when the question is cancelled', async () => {
    useLaunchTrustStore.setState({ pending: null });
    answerUntrusted();
    const { read } = renderPrFlowAndCaptureSend();

    await sendFromTheRowWithoutAClone('review this PR');
    await waitFor(() =>
      expect(useLaunchTrustStore.getState().pending).not.toBeNull(),
    );

    act(() => useLaunchTrustStore.getState().answer(false));

    await waitFor(() =>
      expect(useLaunchTrustStore.getState().pending).toBeNull(),
    );
    // The draft stays for another try, and no send went out.
    expect(screen.getByRole('textbox')).toHaveValue('review this PR');
    expect(read()).toBeUndefined();
  });
});

// Minimal PR factory for fixtures that exercise the repo-grouping
// divider rendering. Only fills the fields PRTab actually reads.
function prFixture(overrides: {
  number: number;
  repo_owner: string;
  repo_name: string;
  updated_at: string;
}) {
  return {
    number: overrides.number,
    title: `pr #${overrides.number}`,
    repo_owner: overrides.repo_owner,
    repo_name: overrides.repo_name,
    head_ref: `feat/${overrides.number}`,
    head_repo_owner: overrides.repo_owner,
    head_repo_name: overrides.repo_name,
    draft: false,
    url: `https://github.com/${overrides.repo_owner}/${overrides.repo_name}/pull/${overrides.number}`,
    updated_at: overrides.updated_at,
    author_login: 'someone',
    has_local_clone: false,
    repo_disk_usage_kb: null,
  };
}
