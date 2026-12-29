import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { usePullRequestsQuery, useRepositoriesQuery } from '@delta/api-client';
import { displayBranch } from '@delta/model';
import type {
  PullRequest,
  PullRequestsResponse,
  RepositoryEntry,
} from '@delta/wire-gen';
import { Button, cn, Spinner } from '@delta/ui-kit';
import { useApiClient } from '../../../data/apiContext';
import { useComposerStore } from '../../../store/composerStore';

/**
 * The Pull Request tab: two side-by-side lenses backed by `gh search`.
 *
 * - "Requested for your review" — reviewer lens, drafts excluded.
 *   These are the inbox-style "your turn" PRs.
 * - "Yours" — author lens, drafts included so an in-flight draft
 *   branch can be resumed in one click.
 *
 * Clicking a row pre-fills the composer, the same way for every row:
 * - where the session starts — the registered clone's
 *   `recently_used_clone_path` when the PR's repository has a local clone
 *   (sent as `workdir`), or else the repository itself (sent as
 *   `repository`), which the server clones into Delta's home first while the
 *   session waits;
 * - worktree on, with `start_point.kind = 'use_remote_branch'` keyed
 *   to the PR's head ref. (The head ref is by definition a
 *   non-default branch, which is why a PR pick always runs in a
 *   worktree rather than offering the choice.)
 * - `pr` provenance, which both highlights the picked row and locks the
 *   composer's worktree controls to that branch — the session is for the
 *   PR, so there is nothing left to choose.
 *
 * Two rows start nothing, and picking one says why instead, before anything is
 * cloned:
 * - a pull request from a fork: its head branch lives in the fork, so neither
 *   a clone of the base repository can check it out nor the session push to
 *   it;
 * - a row with a local clone while the repositories list has failed: the
 *   clone cannot be found, and starting in the repository instead would have
 *   Delta clone it again into its home. (While the list first loads the whole
 *   tab waits for it.)
 *
 * Trust is asked at Send, as for any start (`confirmLaunchTrust`): about the
 * repository before it is cloned, and, once cloned, about the branch's own
 * agent settings by the session itself.
 *
 * When `gh` is missing or unauthenticated the use case reports
 * `gh_available: false`, the list is empty, and a small slate-tone
 * banner points at `gh auth login`, with a button to check again (the server
 * checks again on every request until `gh` is set up). The tab keeps rendering —
 * it does not display a full-screen error — so the rest of the picker stays
 * usable.
 */
export function PRTab() {
  const client = useApiClient();
  // Two independent queries so flipping between sections does not
  // invalidate the other (or worse, refetch them both on every render).
  const reviewerQuery = usePullRequestsQuery(client, 'reviewer', true);
  const authorQuery = usePullRequestsQuery(client, 'author', true);
  // The repositories query backs the "where do I send the worktree to?"
  // lookup — `usePullRequestsQuery` only tells us whether a clone
  // exists; the actual default path comes from
  // `recently_used_clone_path` on the matching repository entry.
  const repositoriesQuery = useRepositoriesQuery(client, true);

  const setNewSessionWorkdirFromPr = useComposerStore(
    (state) => state.setNewSessionWorkdirFromPr,
  );
  const setNewSessionRepositoryFromPr = useComposerStore(
    (state) => state.setNewSessionRepositoryFromPr,
  );
  // The picked row's highlight follows the pick's provenance, so it can only
  // ever agree with what the composer will actually launch: any later directory
  // pick resets the provenance and the highlight goes with it.
  const workdirSource = useComposerStore(
    (state) => state.newSessionWorkdirSource,
  );
  const selectedPrUrl = workdirSource.kind === 'pr' ? workdirSource.url : null;
  // Why the last row picked could not start, shown until another pick.
  const [refusal, setRefusal] = useState<PickRefusal | null>(null);
  // The refusal on screen. A Retry that answers late picks its row only while
  // its refusal is still this one: a pick made since, or leaving the tab,
  // replaces it.
  const currentRefusal = useRef<PickRefusal | null>(null);
  useEffect(() => {
    currentRefusal.current = refusal;
  }, [refusal]);
  useEffect(
    () => () => {
      currentRefusal.current = null;
    },
    [],
  );

  // The PR endpoint's `gh_available` is the same value for both
  // lenses (it reflects whether `gh auth status` worked, not the
  // lens choice), so a single read is enough. Treat a missing
  // response as "still loading" — the banner only fires after at
  // least one query has resolved.
  const ghAvailable = !!(
    reviewerQuery.data?.gh_available ?? authorQuery.data?.gh_available
  );
  // The repositories list is waited for too: a row picked before it arrives
  // would find no clone in the index and start in the repository, which has
  // Delta clone it again into its home beside the clone already here. Only its
  // first load is: once it has failed, a Retry loads it again behind the
  // refusal's notice, which says so, rather than behind a spinner over the tab.
  const isAnyLoading =
    reviewerQuery.isLoading ||
    authorQuery.isLoading ||
    (repositoriesQuery.isLoading && repositoriesQuery.errorUpdateCount === 0);
  const isAnyError = reviewerQuery.isError || authorQuery.isError;

  // Build the `<owner>/<repo>` → recently-used clone-path index so a
  // row click resolves the registered clone in O(1).
  const cloneIndex = useMemo(
    () => buildCloneIndex(repositoriesQuery.data?.repositories ?? []),
    [repositoriesQuery.data?.repositories],
  );

  // `index` is `null` while the repositories list has not loaded.
  const pickPr = (pr: PullRequest, index: Map<string, string> | null) => {
    const repo = repoKey(pr.repo_owner, pr.repo_name);
    if (isFromFork(pr)) {
      setRefusal({ kind: 'fork', pr });
      return;
    }
    // Without the repositories list the local clone cannot be found, and
    // starting in the repository would clone it again into Delta's home.
    if (pr.has_local_clone && index === null) {
      setRefusal({ kind: 'clones-unknown', pr });
      return;
    }
    setRefusal(null);
    // `has_local_clone` and the repositories list are read separately, so the
    // former can claim a clone the index does not list. Start in the
    // repository then too: the server reuses its own clone, or makes one.
    const clonePath = pr.has_local_clone ? index?.get(repo) : undefined;
    if (clonePath === undefined) {
      setNewSessionRepositoryFromPr(pr);
      return;
    }
    setNewSessionWorkdirFromPr(clonePath, pr);
  };
  const onPickPr = (pr: PullRequest) =>
    pickPr(pr, repositoriesQuery.data !== undefined ? cloneIndex : null);

  if (isAnyLoading) {
    return <Spinner label="Loading pull requests…" />;
  }

  if (isAnyError) {
    return (
      <div
        className="rounded-sm border border-danger/30 bg-danger/10 px-3 py-2 text-caption text-danger"
        data-testid="pr-tab-error"
        role="alert"
      >
        Could not load pull requests. The Repository tab still works.
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="new-session-pr-tab">
      {!ghAvailable && (
        <GhUnavailableHint
          checking={reviewerQuery.isFetching || authorQuery.isFetching}
          onRecheck={() => {
            void reviewerQuery.refetch();
            void authorQuery.refetch();
          }}
        />
      )}
      {refusal !== null && (
        <PickRefusalNotice
          refusal={refusal}
          stillPicked={
            workdirSource.kind === 'pr' && workdirSource.url !== refusal.pr.url
              ? `${workdirSource.repo_owner}/${workdirSource.repo_name}#${workdirSource.number}`
              : null
          }
          retrying={repositoriesQuery.isFetching}
          onRetry={() => {
            // Picked again once the list loads, unless another row was
            // picked meanwhile; the notice stays while it still cannot.
            const retried = refusal;
            const { pr } = retried;
            void repositoriesQuery.refetch().then((result) => {
              if (
                result.data !== undefined &&
                currentRefusal.current === retried
              ) {
                pickPr(pr, buildCloneIndex(result.data.repositories));
              }
            });
          }}
        />
      )}
      <PrSection
        testId="pr-tab-reviewer"
        heading="Requested for your review"
        emptyMessage="No reviewer-requested PRs."
        data={reviewerQuery.data}
        onPick={onPickPr}
        selectedPrUrl={selectedPrUrl}
      />
      <PrSection
        testId="pr-tab-author"
        heading="Yours"
        emptyMessage="No open PRs you authored."
        data={authorQuery.data}
        onPick={onPickPr}
        selectedPrUrl={selectedPrUrl}
      />
    </div>
  );
}

/**
 * Index from `<owner>/<repo>` to the registered clone path the picker
 * should pre-fill when a row of that repo is clicked. Only matches the
 * `github.com`-shaped identity keys; path-keyed entries (origin unset)
 * can never collide with a PR by construction.
 */
function buildCloneIndex(repositories: RepositoryEntry[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const repo of repositories) {
    // The backend normaliser produces `github.com/<owner>/<repo>` for
    // GitHub origins. A leading `/` flags a path-keyed entry.
    if (!repo.identity_key.startsWith('github.com/')) {
      continue;
    }
    const segments = repo.identity_key.split('/');
    // host/owner/repo or host/owner/.../repo — take the last two
    // segments as `owner/repo`, matching the wire `display_name` rule.
    if (segments.length < 3) {
      continue;
    }
    const key = `${segments[segments.length - 2]}/${segments[segments.length - 1]}`;
    index.set(key, repo.recently_used_clone_path);
  }
  return index;
}

function repoKey(owner: string, name: string): string {
  return `${owner}/${name}`;
}

/**
 * Whether `pr` proposes a branch of another repository than its base (a fork),
 * compared as GitHub compares names: ignoring case.
 */
function isFromFork(pr: PullRequest): boolean {
  return (
    repoKey(pr.head_repo_owner, pr.head_repo_name).toLowerCase() !==
    repoKey(pr.repo_owner, pr.repo_name).toLowerCase()
  );
}

/**
 * A picked row that started nothing, and why: it is from a fork, or it has a
 * local clone the failed repositories list cannot locate.
 */
interface PickRefusal {
  kind: 'fork' | 'clones-unknown';
  pr: PullRequest;
}

/**
 * Why the row just picked started nothing. It sits above the lists, so it is
 * scrolled into view for each new refusal, and it says which pull request the
 * composer still holds when an earlier pick stays.
 */
function PickRefusalNotice({
  refusal,
  stillPicked,
  retrying,
  onRetry,
}: {
  refusal: PickRefusal;
  /** The `owner/repo#N` an earlier pick left in the composer, if any. */
  stillPicked: string | null;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { pr } = refusal;
  const label = `${pr.repo_owner}/${pr.repo_name}#${pr.number}`;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [refusal]);
  return (
    <div
      ref={ref}
      className="rounded-sm border border-warning/30 bg-warning/10 px-3 py-2 text-caption text-fg"
      data-testid="pr-tab-pick-refused"
      data-reason={refusal.kind}
      role="alert"
    >
      {refusal.kind === 'fork' ? (
        <p>
          {label} cannot be started: its branch is in the fork{' '}
          <span className="font-mono text-code">
            {pr.head_repo_owner}/{pr.head_repo_name}
          </span>
          , which Delta does not clone, and a session could not push to it.
          {stillPicked !== null && ` ${stillPicked} is still picked.`}
        </p>
      ) : (
        <p>
          {label} cannot be started yet: Delta has a clone of{' '}
          <span className="font-mono text-code">
            {pr.repo_owner}/{pr.repo_name}
          </span>{' '}
          but could not load the repositories it knows, so it cannot tell where
          that clone is.
          {stillPicked !== null && ` ${stillPicked} is still picked.`}{' '}
          <Button variant="ghost" size="sm" onClick={onRetry} disabled={retrying}>
            {retrying ? 'Retrying…' : 'Retry'}
          </Button>
        </p>
      )}
    </div>
  );
}

interface PrSectionProps {
  testId: string;
  heading: string;
  emptyMessage: string;
  data: PullRequestsResponse | undefined;
  onPick: (pr: PullRequest) => void;
  selectedPrUrl: string | null;
}

function PrSection({
  testId,
  heading,
  emptyMessage,
  data,
  onPick,
  selectedPrUrl,
}: PrSectionProps) {
  const prs = data?.pull_requests ?? [];
  // Adjacency-group the section's rows by repo so a multi-PR repo
  // visually clusters. Sort by repo first, then by recency within
  // each repo, so the "newer first" overall reading is preserved
  // inside each cluster.
  const grouped = useMemo(() => groupPrsByRepo(prs), [prs]);

  return (
    <section className="space-y-1" data-testid={testId}>
      <h3 className="text-caption font-semibold uppercase tracking-wide text-fg-subtle">
        {heading}
      </h3>
      {grouped.length === 0 ? (
        <p className="text-caption text-fg-subtle">{emptyMessage}</p>
      ) : (
        <ul className="space-y-0.5">
          {grouped.map((row, index) => (
            <Fragment
              key={`${row.pr.repo_owner}/${row.pr.repo_name}#${row.pr.number}`}
            >
              {row.isRepoFirstRow && index > 0 && (
                <li
                  role="separator"
                  data-testid="pr-tab-repo-divider"
                  className="my-1 border-t border-border-default"
                />
              )}
              <li>
                <PrRow
                  pr={row.pr}
                  onPick={onPick}
                  isSelected={row.pr.url === selectedPrUrl}
                />
              </li>
            </Fragment>
          ))}
        </ul>
      )}
    </section>
  );
}

interface GroupedPrRow {
  pr: PullRequest;
  /** True for the first PR row inside each repo's cluster — drives
   *  the horizontal divider rendered above the row so adjacent repo
   *  clusters are visually separated. */
  isRepoFirstRow: boolean;
}

function groupPrsByRepo(prs: PullRequest[]): GroupedPrRow[] {
  const sorted = [...prs].sort((a, b) => {
    const aRepo = `${a.repo_owner}/${a.repo_name}`;
    const bRepo = `${b.repo_owner}/${b.repo_name}`;
    if (aRepo !== bRepo) {
      return aRepo < bRepo ? -1 : 1;
    }
    // Newer first inside a repo cluster.
    return a.updated_at < b.updated_at ? 1 : -1;
  });
  let lastRepo: string | null = null;
  return sorted.map((pr) => {
    const repo = `${pr.repo_owner}/${pr.repo_name}`;
    const isRepoFirstRow = repo !== lastRepo;
    lastRepo = repo;
    return { pr, isRepoFirstRow };
  });
}

interface PrRowProps {
  pr: PullRequest;
  onPick: (pr: PullRequest) => void;
  isSelected: boolean;
}

function PrRow({ pr, onPick, isSelected }: PrRowProps) {
  const repoLabel = `${pr.repo_owner}/${pr.repo_name}#${pr.number}`;
  return (
    <button
      type="button"
      onClick={() => onPick(pr)}
      aria-pressed={isSelected}
      data-testid="pr-tab-row"
      data-has-local-clone={pr.has_local_clone ? 'true' : 'false'}
      data-selected={isSelected ? 'true' : 'false'}
      title={pr.url}
      className={cn(
        'flex w-full min-w-0 flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-caption',
        isSelected
          ? 'bg-accent/10 text-accent ring-1 ring-accent-disabled'
          : 'text-fg hover:bg-surface-elevated-hover',
      )}
    >
      <div className="flex w-full min-w-0 items-center gap-2">
        <span className="shrink-0 font-mono text-code font-medium text-fg">
          {repoLabel}
        </span>
        <span className="min-w-0 flex-1 truncate">{pr.title}</span>
        {pr.draft && (
          <span className="shrink-0 rounded-sm bg-warning/10 px-1.5 py-0.5 text-caption uppercase tracking-wide text-warning">
            draft
          </span>
        )}
        {isFromFork(pr) && (
          <span
            className="shrink-0 rounded-sm bg-surface-elevated px-1.5 py-0.5 text-caption uppercase tracking-wide text-fg-subtle"
            title={`From the fork ${pr.head_repo_owner}/${pr.head_repo_name}`}
          >
            fork
          </span>
        )}
      </div>
      <div className="flex w-full min-w-0 items-center gap-2 text-caption text-fg-subtle">
        <span className="shrink-0 font-mono text-code" title={pr.head_ref}>
          {displayBranch(pr.head_ref)}
        </span>
        <span aria-hidden>·</span>
        <span className="shrink-0">{formatRelative(pr.updated_at)}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0">{pr.author_login}</span>
      </div>
    </button>
  );
}

function GhUnavailableHint({
  checking,
  onRecheck,
}: {
  checking: boolean;
  onRecheck: () => void;
}) {
  return (
    <p
      className="text-caption text-fg-subtle"
      data-testid="pr-tab-gh-unavailable"
    >
      Run{' '}
      <code className="rounded-sm bg-surface-sunken px-1 py-0.5 font-mono text-code text-fg">
        gh auth login
      </code>{' '}
      to enable this tab, then check again.{' '}
      <Button variant="ghost" size="sm" onClick={onRecheck} disabled={checking}>
        {checking ? 'Checking…' : 'Check again'}
      </Button>
    </p>
  );
}

/**
 * Coarse-grained "x ago" formatter so the rows do not need a heavy
 * date library. Falls back to the ISO timestamp on parse failure so
 * an unexpected gh date format still renders something readable.
 */
function formatRelative(iso: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) {
    return iso;
  }
  const ms = Date.now() - then;
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.round(hours / 24);
  if (days < 30) {
    return `${days}d ago`;
  }
  const months = Math.round(days / 30);
  if (months < 12) {
    return `${months}mo ago`;
  }
  const years = Math.round(months / 12);
  return `${years}y ago`;
}
