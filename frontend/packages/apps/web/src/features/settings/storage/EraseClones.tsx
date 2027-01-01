import { useStorageDeltaClonesQuery } from '@delta/api-client';
import { Button } from '@delta/ui-kit';
import { useApiClient } from '../../../data/apiContext';
import { cloneKeepReasonText } from './cloneRemovalText';
import { errorMessage } from './StorageParts';

/**
 * The Erase everything preview's account of Delta's own clones of
 * repositories, under its home (`<home>/repos/<owner>/<repo>`): the ones
 * erasing removes, by repository, the ones worktrees that stay are still made
 * from, and the ones it keeps because they hold work, with why — and, for the
 * ones it removes, that anything outside Delta referring to their paths will
 * break. All come from `GET /api/storage/delta-clones`, which reads the clones
 * the erase itself considers and asks git about each as the erase does.
 * `active` gates the fetch to while the category is shown.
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
  const removed = clones.filter((clone) => clone.erase_kept_reason === null);
  // The server leaves out the clean worktrees the erase removes first, so
  // `worktree_left` means a worktree that stays (a dirty one, say) is still
  // made from the clone, and the clone stays with it.
  const withWorktrees = clones.filter(
    (clone) => clone.erase_kept_reason === 'worktree_left',
  );
  const kept = clones.flatMap((clone) =>
    clone.erase_kept_reason === null || clone.erase_kept_reason === 'worktree_left'
      ? []
      : [
          {
            path: clone.path,
            repository: clone.repository,
            reason:
              clone.erase_kept_reason === 'failed'
                ? // Nothing is removed yet: what failed is the check.
                  `checking it for work failed${clone.erase_detail ? `: ${clone.erase_detail}` : ''}`
                : cloneKeepReasonText(clone.erase_kept_reason, clone.erase_detail),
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
                {clone.repository}
              </li>
            ))}
          </ul>
          <p className="text-warning" data-testid="storage-erase-clones-warning">
            Anything outside Delta that refers to one of these paths — a
            symlink, a setting, a script — will break. Files git ignores in them
            are removed too.
          </p>
        </div>
      )}
      {withWorktrees.length > 0 && (
        <div data-testid="storage-erase-clones-with-worktrees">
          <p>
            These clones of repositories have worktrees made from them that
            will stay. Each stays while one of those worktrees does:
          </p>
          <ul className="flex flex-col gap-0.5">
            {withWorktrees.map((clone) => (
              <li key={clone.path} className="font-mono text-code" title={clone.path}>
                {clone.repository}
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
                  {clone.repository}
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
