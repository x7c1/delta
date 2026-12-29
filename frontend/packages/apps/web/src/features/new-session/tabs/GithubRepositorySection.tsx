import type { GithubRepository } from '@delta/wire-gen';
import { Button, Spinner, cn } from '@delta/ui-kit';
import { useComposerStore } from '../../../store/composerStore';
import {
  githubSlug,
  isStartableName,
  type GithubRepositoryRows,
} from './githubRepositoryRows';

interface GithubRepositorySectionProps {
  github: GithubRepositoryRows;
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
          , then restart Delta: it checks for{' '}
          <code className="rounded-sm bg-surface-sunken px-1 py-0.5 font-mono text-code text-fg">
            gh
          </code>{' '}
          only once while it runs. Or start in a folder from the{' '}
          <Button variant="ghost" size="sm" onClick={() => setTab('directory')}>
            Directory tab
          </Button>
          .
        </p>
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
  isPicked: boolean;
  onPick: () => void;
}

/**
 * One repository from GitHub. A repository with no commit has no default
 * branch, and one whose name Delta does not take (see {@link isStartableName})
 * is refused by the server, so no session can start in either: its row is
 * disabled and says why. Whether Delta has a clone of it is deliberately not
 * shown.
 */
function GithubRepositoryRow({ repository, isPicked, onPick }: GithubRepositoryRowProps) {
  const nameRefused =
    !isStartableName(repository.owner) || !isStartableName(repository.name);
  const reason =
    repository.default_branch === null
      ? 'No commits yet, so a session cannot start in it.'
      : nameRefused
        ? 'Delta cannot start a session in a repository whose name begins with a dot or a hyphen.'
        : null;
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
