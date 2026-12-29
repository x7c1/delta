import type { GithubRepository } from '@delta/wire-gen';
import { Button, Spinner, cn } from '@delta/ui-kit';
import { useComposerStore } from '../../../store/composerStore';
import {
  githubSlug,
  isStartableName,
  type GithubRepositoryRows,
} from './githubRepositoryRows';

/**
 * Where the list of repositories Delta knows stands: through it the tab finds
 * Delta's clones of a repository, so a GitHub row with a local clone waits for
 * it.
 */
export type KnownRepositoriesState = 'loaded' | 'loading' | 'failed';

interface GithubRepositorySectionProps {
  github: GithubRepositoryRows;
  knownRepositories: KnownRepositoriesState;
  /** The `owner/name` of the GitHub repository picked, if one is. */
  pickedSlug: string | null;
  onPick: (repository: GithubRepository) => void;
}

/**
 * The Repository tab's repositories from GitHub, below the ones Delta knows:
 * the account's recent repositories, or what a search or a lookup found. Its
 * loading, failure and `gh`-unavailable states are shown here, in place, so
 * none of them hides the repositories Delta knows above.
 */
export function GithubRepositorySection({
  github,
  knownRepositories,
  pickedSlug,
  onPick,
}: GithubRepositorySectionProps) {
  const setTab = useComposerStore((state) => state.setNewSessionTab);

  if (github.ghUnavailable) {
    return (
      <section
        className="space-y-1 rounded-sm border border-border-default bg-surface-elevated px-3 py-2 text-caption text-fg-muted"
        data-testid="repository-tab-gh-unavailable"
      >
        <p className="font-medium text-fg">
          Repositories on GitHub need the GitHub CLI.
        </p>
        <p>
          Install{' '}
          <code className="rounded-sm bg-surface-sunken px-1 py-0.5 font-mono text-code text-fg">
            gh
          </code>{' '}
          and run{' '}
          <code className="rounded-sm bg-surface-sunken px-1 py-0.5 font-mono text-code text-fg">
            gh auth login
          </code>
          , then check again. Or start in a folder from the{' '}
          <Button variant="ghost" size="sm" onClick={() => setTab('directory')}>
            Directory tab
          </Button>
          .
        </p>
        <Button
          variant="secondary"
          size="sm"
          onClick={github.recheckGh}
          disabled={github.checkingGh}
        >
          {github.checkingGh ? 'Checking…' : 'Check again'}
        </Button>
      </section>
    );
  }

  return (
    <section className="space-y-1" data-testid="repository-tab-github">
      <h3 className="flex items-center gap-2 text-caption font-semibold uppercase tracking-wide text-fg-subtle">
        On GitHub
        {github.searching && <Spinner aria-label="Searching GitHub" />}
      </h3>
      {github.loading && <Spinner label="Loading repositories from GitHub…" />}
      {github.failed && (
        <p
          className="rounded-sm border border-danger/30 bg-danger/10 px-2 py-1 text-caption text-danger"
          data-testid="repository-tab-github-error"
          role="alert"
        >
          Could not load repositories from GitHub.{' '}
          <Button variant="ghost" size="sm" onClick={github.retry}>
            Retry
          </Button>
        </p>
      )}
      {github.notFound !== null && (
        <p
          className="text-caption text-fg-muted"
          data-testid="repository-tab-github-not-found"
        >
          {github.notFound} was not found on GitHub. Check that{' '}
          <code className="font-mono text-code">gh</code> is logged in to an
          account that can see it (
          <code className="font-mono text-code">gh auth status</code>).
        </p>
      )}
      {github.lookupFailed && (
        <p
          className="text-caption text-danger"
          data-testid="repository-tab-github-lookup-error"
          role="alert"
        >
          Could not look that repository up on GitHub.{' '}
          <Button variant="ghost" size="sm" onClick={github.retry}>
            Retry
          </Button>
        </p>
      )}
      {github.rows.length > 0 && (
        <ul className="space-y-0.5">
          {github.rows.map((repository) => {
            const slug = githubSlug(repository);
            return (
              <li key={slug}>
                <GithubRepositoryRow
                  repository={repository}
                  knownRepositories={knownRepositories}
                  isPicked={pickedSlug === slug}
                  onPick={() => onPick(repository)}
                />
              </li>
            );
          })}
        </ul>
      )}
      {!github.loading &&
        !github.failed &&
        !github.lookupFailed &&
        !github.searching &&
        github.rows.length === 0 &&
        github.notFound === null && (
          <p className="text-caption text-fg-subtle" data-testid="repository-tab-github-empty">
            No matching repositories on GitHub.
          </p>
        )}
      {github.more !== null && (
        <p className="text-caption text-fg-subtle" data-testid="repository-tab-github-more">
          {github.more === 'search'
            ? 'More repositories match than are shown. Type more of the name to narrow them down.'
            : 'These are your most recently pushed repositories. Type to search for others.'}
        </p>
      )}
    </section>
  );
}

interface GithubRepositoryRowProps {
  repository: GithubRepository;
  knownRepositories: KnownRepositoriesState;
  isPicked: boolean;
  onPick: () => void;
}

/**
 * Why no session can start from `repository` yet, or `null` when one can.
 *
 * A repository with no commit has no default branch, and one whose name Delta
 * does not take (see {@link isStartableName}) is refused by the server. Delta's
 * clones of a repository are found through the list of repositories Delta
 * knows; until that list has loaded, picking a row with a local clone would
 * start in the repository itself and could have Delta clone it again into its
 * home, so the row waits.
 */
function unavailableReason(
  repository: GithubRepository,
  knownRepositories: KnownRepositoriesState,
): string | null {
  if (repository.default_branch === null) {
    return 'No commits yet, so a session cannot start in it.';
  }
  if (!isStartableName(repository.owner) || !isStartableName(repository.name)) {
    return 'Delta cannot start a session in a repository whose name begins with a hyphen.';
  }
  if (repository.has_local_clone && knownRepositories === 'loading') {
    return 'Delta has a clone of it: wait for the repositories Delta knows to load, then pick that clone.';
  }
  if (repository.has_local_clone && knownRepositories === 'failed') {
    return 'Delta has a clone of it, but could not load the repositories it knows, so it cannot tell where that clone is.';
  }
  return null;
}

/**
 * One repository from GitHub. When no session can start from it (see
 * {@link unavailableReason}), its row is disabled and says why. Whether Delta
 * has a clone of it is otherwise deliberately not shown.
 */
function GithubRepositoryRow({
  repository,
  knownRepositories,
  isPicked,
  onPick,
}: GithubRepositoryRowProps) {
  const reason = unavailableReason(repository, knownRepositories);
  const unavailable = reason !== null;
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={unavailable}
      aria-pressed={isPicked}
      className={cn(
        'flex w-full min-w-0 items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left',
        unavailable
          ? 'cursor-not-allowed text-fg-subtle'
          : 'hover:bg-surface-elevated-hover',
        isPicked
          ? 'bg-accent/10 text-accent ring-1 ring-accent-disabled'
          : !unavailable && 'text-fg',
      )}
      data-testid="repository-tab-github-row"
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-caption font-medium">{githubSlug(repository)}</div>
        {reason !== null && (
          <div className="truncate text-caption text-fg-subtle">{reason}</div>
        )}
      </div>
    </button>
  );
}
