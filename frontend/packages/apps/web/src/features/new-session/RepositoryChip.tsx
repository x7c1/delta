import { useComposerStore } from '../../store/composerStore';
import { LargeRepositoryNotice } from './LargeRepositoryNotice';

/**
 * The repository a new session starts in when it was picked from GitHub on the
 * Repository tab (`composerStore.newSessionRepository`), shown where the
 * directory chip shows a picked directory — and, when Delta has no clone of it
 * yet and it is large, the notice that the first setup takes a while. Renders
 * nothing when no repository is picked.
 */
export function RepositoryChip() {
  const repository = useComposerStore((state) => state.newSessionRepository);
  if (repository === null) {
    return null;
  }
  const slug = `${repository.owner}/${repository.name}`;
  return (
    <>
      <div
        className="flex items-center gap-2 rounded-sm border border-accent/30 bg-accent/10 px-2 py-1 text-caption"
        data-testid="repository-chip"
      >
        <span className="shrink-0 font-medium text-accent">Start in:</span>
        <span className="min-w-0 flex-1 truncate font-mono text-code text-fg" title={slug}>
          {slug}
        </span>
      </div>
      {!repository.hasLocalClone && (
        <LargeRepositoryNotice diskUsageKb={repository.diskUsageKb} />
      )}
    </>
  );
}
