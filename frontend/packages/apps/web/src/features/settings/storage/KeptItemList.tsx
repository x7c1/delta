import type { KeptItem } from '@delta/wire-gen';
import { cloneRepository, keptCloneReason, removedCloneText } from './cloneRemovalText';

/** What a kept item's reason says, after "because". */
const KEEP_REASON_TEXT: Record<KeptItem['reason'], string> = {
  dirty: 'it has uncommitted or untracked files',
  unmerged: 'it is not merged',
  not_created_by_delta: 'Delta did not create it',
  worktree_kept: 'its worktree was kept',
  in_use_by_another_session: 'another session works in it',
  not_registered: 'git does not know it as a worktree',
  unpushed_commits: 'it has commits not pushed to any remote',
  stash: 'it has a stash',
  worktree_left: 'a worktree still uses it',
  failed: 'removing it failed',
};

const KIND_TEXT: Record<KeptItem['kind'], string> = {
  worktree: 'Worktree',
  branch: 'Branch',
  trust_entry: 'Trust entry for',
  clone: 'Clone',
};

/** A reason with the server's detail appended, when it carried one. */
export function withDetail(text: string, detail: string | null): string {
  return detail ? `${text}: ${detail}` : text;
}

/**
 * The worktrees, branches, trust entries and clones a removal kept on disk,
 * each with why — the `kept` list both the bulk session removal and the erase
 * answer with. A clone of Delta's is named by its repository, then its path
 * (as `keptCloneText` words it).
 */
export function KeptItemList({ kept, testId }: { kept: KeptItem[]; testId: string }) {
  return (
    <ul className="flex flex-col gap-0.5 text-fg-muted" data-testid={testId}>
      {kept.map((item) => (
        <li key={`${item.session_id ?? ''}:${item.kind}:${item.target}`}>
          {item.kind === 'clone' ? (
            <>
              Kept the clone of {cloneRepository(item.target)} at{' '}
              <span className="font-mono">{item.target}</span>: {keptCloneReason(item)}.
            </>
          ) : (
            <>
              {KIND_TEXT[item.kind]} <span className="font-mono">{item.target}</span>,
              because {withDetail(KEEP_REASON_TEXT[item.reason], item.detail)}.
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** One line per clone of Delta's a removal took, named by its repository. */
export function RemovedClones({ paths, testId }: { paths: string[]; testId: string }) {
  if (paths.length === 0) {
    return null;
  }
  return (
    <ul className="flex flex-col gap-0.5 text-fg-muted" data-testid={testId}>
      {paths.map((path) => (
        <li key={path}>{removedCloneText(path)}.</li>
      ))}
    </ul>
  );
}
