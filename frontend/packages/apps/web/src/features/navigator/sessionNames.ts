import { displayBranch } from '@delta/model';
import type { SessionListItem } from '@delta/wire-gen';

/**
 * The name a session goes by where there is room for one line: the branch it
 * was launched on, or its title, or a slice of its id.
 */
export function sessionName(item: SessionListItem): string {
  const branch = item.session.branch_at_launch;
  return branch === null
    ? (item.session.title ?? item.session.id.slice(0, 8))
    : displayBranch(branch);
}

/** The last segment of the session's repository, or of its directory. */
export function repositoryName(item: SessionListItem): string {
  return (
    (item.session.repository_display_name ?? item.session.cwd)
      .split('/')
      .filter((part) => part !== '')
      .at(-1) ?? '?'
  );
}
