import { useStorageDeltaClonesQuery } from '@delta/api-client';
import { Button } from '@delta/ui-kit';
import { useApiClient } from '../../../data/apiContext';
import { cloneKeepReasonText, cloneRepository } from './cloneRemovalText';
import { errorMessage } from './StorageParts';

/**
 * The Erase everything preview's account of Delta's own clones of
 * repositories, under its home (`<home>/repos/<owner>/<repo>`): the ones
 * erasing removes, by repository, the ones worktrees are still made from, and
 * the ones it keeps because they hold work, with why. All come from
 * `GET /api/storage/delta-clones`, which reads the clones the erase itself
 * considers and asks git about each as the erase does. `active` gates the
 * fetch to while the category is shown.
 */
export function EraseClones({ active }: { active: boolean }) {
  const client = useApiClient();
  const query = useStorageDeltaClonesQuery(client, active);

  if (query.isPending) {
    return (
      <p className="text-caption text-fg-muted">
        Checking Delta&apos;s clones of repositories…
      </p>
    );
  }
  if (query.isError) {
    return (
      <div className="flex items-center gap-2">
        <p
          className="text-caption text-danger"
          data-testid="storage-erase-clones-error"
        >
          Could not list Delta&apos;s clones of repositories:{' '}
          {errorMessage(query.error)}
        </p>
        <Button size="sm" variant="secondary" onClick={() => query.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  const clones = query.data.clones;
  if (clones.length === 0) {
    return (
      <p className="text-caption text-fg-muted" data-testid="storage-erase-clones">
        Delta holds no clone of a repository.
      </p>
    );
  }
  const removed = clones.filter((clone) => clone.kept_reason === null);
  // Asked now, a clone a session's worktree is made from answers
  // `worktree_left`, yet the erase removes that worktree first when it is
  // clean and only then asks the clone again. So such a clone is neither
  // promised to stay nor to go: it is said to follow its worktrees.
  const withWorktrees = clones.filter(
    (clone) => clone.kept_reason === 'worktree_left',
  );
  const kept = clones.flatMap((clone) =>
    clone.kept_reason === null || clone.kept_reason === 'worktree_left'
      ? []
      : [
          {
            path: clone.path,
            reason:
              clone.kept_reason === 'failed'
                ? // Nothing is removed yet: what failed is the check.
                  `checking it for work failed${clone.detail ? `: ${clone.detail}` : ''}`
                : cloneKeepReasonText(clone.kept_reason, clone.detail),
          },
        ],
  );
  return (
    <div
      className="flex flex-col gap-1 text-caption text-fg-muted"
      data-testid="storage-erase-clones"
    >
      {removed.length > 0 && (
        <div data-testid="storage-erase-clones-removed">
          <p>These clones of repositories hold no work and will be removed:</p>
          <ul className="flex flex-col gap-0.5">
            {removed.map((clone) => (
              <li key={clone.path} className="font-mono text-code" title={clone.path}>
                {cloneRepository(clone.path)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {withWorktrees.length > 0 && (
        <div data-testid="storage-erase-clones-with-worktrees">
          <p>
            These clones of repositories have worktrees made from them. Each
            stays while one of those worktrees does, and is removed with them
            otherwise, unless it holds work of its own:
          </p>
          <ul className="flex flex-col gap-0.5">
            {withWorktrees.map((clone) => (
              <li key={clone.path} className="font-mono text-code" title={clone.path}>
                {cloneRepository(clone.path)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {kept.length > 0 && (
        <div data-testid="storage-erase-clones-kept">
          <p>These clones of repositories will stay:</p>
          <ul className="flex flex-col gap-0.5">
            {kept.map((clone) => (
              <li key={clone.path} title={clone.path}>
                <span className="font-mono text-code text-fg">
                  {cloneRepository(clone.path)}
                </span>
                , because {clone.reason}.
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
