import { displayBranch } from '@delta/model';
import type { Session, SessionListItem } from '@delta/wire-gen';

/**
 * The name a session goes by where there is room for one line: the branch it
 * was launched on, or its title, or a slice of its id.
 */
export function sessionName(item: SessionListItem): string {
  return nameOfSession(item.session);
}

/**
 * {@link sessionName} from the three fields it is made of, for a surface that
 * carries them without the whole list item (Settings → Storage names the
 * sessions that keep a clone by it).
 */
export function nameOfSession(
  session: Pick<Session, 'id' | 'title' | 'branch_at_launch'>,
): string {
  const branch = session.branch_at_launch;
  return branch === null ? (session.title ?? session.id.slice(0, 8)) : displayBranch(branch);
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
