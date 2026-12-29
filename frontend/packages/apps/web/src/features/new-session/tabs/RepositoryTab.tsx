import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ClipboardEvent,
} from 'react';
import { useHomeDirQuery, useRepositoriesQuery } from '@delta/api-client';
import { displayBranch } from '@delta/model';
import type {
  GithubRepository,
  RepositoryEntry,
  RepositoryRef,
} from '@delta/wire-gen';
import { Spinner, cn } from '@delta/ui-kit';
import { useApiClient } from '../../../data/apiContext';
import {
  useComposerStore,
  type ComposerState,
} from '../../../store/composerStore';
import { displayPath } from '../../../utils/displayPath';
import {
  GithubRepositorySection,
  type KnownRepositoriesState,
} from './GithubRepositorySection';
import {
  githubSlug,
  looksLikeRepositoryReference,
  useGithubRepositoryRows,
} from './githubRepositoryRows';

/**
 * Identity-key prefix the picker uses to flag a "this is a path, not an
 * origin URL" repository entry. Backend returns the absolute clone path as
 * the identity key whenever `origin` is unset; we surface that with a
 * subtle pill in the row so it is clear why this entry is not bundled.
 */
const PATH_KEY_PREFIX = '/';

/**
 * Prefix of the selection key a repository picked from GitHub is held under,
 * so it never collides with a known repository's identity key — and so the
 * seeding effect, which only fills an empty selection, leaves the pick alone.
 */
const GITHUB_PICK_PREFIX = 'github:';

/**
 * The repository picked on this tab from GitHub, or `null`: the store's
 * `newSessionRepository` when a directory-provenance pick wrote it, not when a
 * PR pick did.
 */
function pickedFromGithub(state: ComposerState): RepositoryRef | null {
  return state.newSessionWorkdirSource.kind === 'directory'
    ? (state.newSessionRepository?.repository ?? null)
    : null;
}

/**
 * The Repository tab: registered repositories (origin-deduplicated),
 * recency-ordered. Selecting the tab auto-highlights the first (most-recent)
 * repo AND auto-picks its `recently_used_clone_path` (falling back to the
 * first clone) into `composerStore.newSessionWorkdir`, so the panel mounts
 * in a fully-selected state — both a repo row and a clone row read as
 * active — and the user can press Send without first clicking a clone.
 * Clicking a different Repository row replaces the picked clone with that
 * repo's default; picking a different clone from the same repo overrides
 * the default.
 *
 * Per-clone state — branch, launch options, worktree opt-in — will pre-fill
 * once per-session persistence lands. Today the existing override UI under
 * the composer card remains the authoritative knobs.
 *
 * Below the known repositories, the repositories the account can see on
 * GitHub (see {@link GithubRepositorySection}), fetched in the background.
 * The text field above both filters them as it is typed, searches GitHub once
 * typing stops, and looks up a pasted `owner/repo` or GitHub URL. Picking one
 * of them writes `composerStore.newSessionRepository` instead of a workdir, so
 * the send names the repository and the server clones it first when it has to.
 */
export function RepositoryTab() {
  const client = useApiClient();
  const repositoriesQuery = useRepositoriesQuery(client, true);
  const setSelected = useComposerStore((state) => state.setNewSessionWorkdir);
  const selectedPath = useComposerStore((state) => state.newSessionWorkdir);
  // Display-only home abbreviation. The stored `newSessionWorkdir` stays
  // the absolute path.
  const home = useHomeDirQuery(client, true).data?.path ?? null;

  // Memoised so the empty fallback does not hand a fresh array identity to
  // the effects and memos below on every render while the query is pending.
  const repositories = useMemo(
    () => repositoriesQuery.data?.repositories ?? [],
    [repositoriesQuery.data],
  );

  // A repository picked here from GitHub. A PR pick with no local clone also
  // starts in a repository, but it is the PR tab's pick (`pr` provenance), so
  // it highlights nothing here.
  const pickedGithub = useComposerStore((state) => pickedFromGithub(state));
  const pickGithub = useComposerStore((state) => state.setNewSessionRepository);

  // The text field: what is typed, and what was last pasted when it named one
  // repository (looked up at once rather than searched for).
  const [text, setText] = useState('');
  const [pasted, setPasted] = useState<string | null>(null);
  const needle = text.trim().toLowerCase();
  const visibleRepositories = useMemo(
    () =>
      needle.length === 0
        ? repositories
        : repositories.filter(
            (repo) =>
              repo.display_name.toLowerCase().includes(needle) ||
              repo.identity_key.toLowerCase().includes(needle),
          ),
    [repositories, needle],
  );
  const knownKeys = useMemo(
    () => new Set(repositories.map((repo) => repo.identity_key.toLowerCase())),
    [repositories],
  );
  const github = useGithubRepositoryRows(text, pasted, knownKeys);

  // Selected repo, by identity_key — drives the expanded clone list.
  // Defaults to the first (most-recent) repo so the panel reads as "pick a
  // clone" out of the gate rather than "first pick a repo, then pick a
  // clone" — unless a repository from GitHub is already picked (the person
  // left the tab and came back), which the selection then keeps.
  const [selectedRepoKey, setSelectedRepoKey] = useState<string | null>(() => {
    const picked = pickedFromGithub(useComposerStore.getState());
    return picked ? `${GITHUB_PICK_PREFIX}${githubSlug(picked)}` : null;
  });
  useEffect(() => {
    if (repositories.length === 0) {
      return;
    }
    const firstKey = repositories[0].identity_key;
    // Updater form on purpose: React evaluates it against the state as of the
    // flush, not as of the render that queued this effect. The repo rows are
    // clickable the moment they paint, while this seeding effect may still be
    // queued (React defers its passive flush past a commit that overruns the
    // frame budget), so a snapshot-based `selectedRepoKey === null` test would
    // see the pre-click value and snap the selection back to the first repo.
    // Returning `current` unchanged makes the seed a no-op with no re-render.
    setSelectedRepoKey((current) => current ?? firstKey);
  }, [repositories]);

  const selectedRepo = useMemo(
    () =>
      repositories.find((repo) => repo.identity_key === selectedRepoKey) ?? null,
    [repositories, selectedRepoKey],
  );

  // Auto-pick a clone path for `repo` into the composer store. Preference:
  //   1. `recently_used_clone_path` (when it is actually in the clones list)
  //   2. the first clone
  // Skipped when the current selection already belongs to this repo — that
  // means the user explicitly picked a different clone of the same repo and
  // we must not stomp it (e.g. re-clicking the same Repo row, or the
  // mount-time effect firing after a clone was already picked).
  //
  // That guard reads the live store rather than the render-time `selectedPath`
  // snapshot, because this also runs from a passive effect. React defers its
  // passive flush to a later task whenever a commit overruns the scheduler's
  // frame budget, so the clone rows can already be on screen and clicked while
  // the effect that seeds the default is still queued. A captured
  // `selectedPath` would then be evaluated as it stood *before* that click and
  // overwrite the explicit pick with the repo default. Reading at call time
  // makes the outcome independent of when the flush lands, and keeps this
  // callback identity-stable so the seeding effect stops re-running on every
  // selection change.
  const autoPickClone = useCallback(
    (repo: RepositoryEntry) => {
      if (repo.clones.length === 0) {
        return;
      }
      const currentPath = useComposerStore.getState().newSessionWorkdir;
      const alreadyPicked = repo.clones.some(
        (clone) => clone.path === currentPath,
      );
      if (alreadyPicked) {
        return;
      }
      const recent = repo.recently_used_clone_path;
      const recentMatches = repo.clones.some((clone) => clone.path === recent);
      const next = recentMatches ? recent : repo.clones[0].path;
      setSelected(next);
    },
    [setSelected],
  );

  // Mount-time (and selected-repo-change) auto-pick. When the Repository tab
  // first shows or the selected repo changes, write a sensible default clone
  // path into the composer store so the clone row also reads as active and
  // Send is immediately available. The `alreadyPicked` guard inside
  // `autoPickClone` makes this idempotent — if a user has already clicked a
  // clone of the selected repo, this effect is a no-op.
  useEffect(() => {
    if (!selectedRepo) {
      return;
    }
    autoPickClone(selectedRepo);
  }, [selectedRepo, autoPickClone]);

  // Clicking a Repository row both highlights it and routes through the same
  // auto-pick so the picked clone follows the picked repo. Idempotent for a
  // same-repo reclick — `autoPickClone` short-circuits when the existing
  // selection already belongs to the clicked repo.
  const handleRepoClick = useCallback(
    (repo: RepositoryEntry) => {
      setSelectedRepoKey(repo.identity_key);
      autoPickClone(repo);
    },
    [autoPickClone],
  );

  // Picking a repository from GitHub: the composer starts there, cloning it
  // first when Delta has no clone. The known repositories' highlight and
  // clone list go, since no clone of theirs is picked any more.
  const handleGithubPick = useCallback(
    (repository: GithubRepository) => {
      setSelectedRepoKey(`${GITHUB_PICK_PREFIX}${githubSlug(repository)}`);
      pickGithub({
        repository: { owner: repository.owner, name: repository.name },
        // The size matters only for a clone still to be made: with Delta's
        // clone already there, there is no first setup to warn about.
        diskUsageKb: repository.has_local_clone ? null : repository.disk_usage_kb,
      });
    },
    [pickGithub],
  );

  const handlePaste = useCallback((event: ClipboardEvent<HTMLInputElement>) => {
    const pastedText = event.clipboardData.getData('text').trim();
    setPasted(looksLikeRepositoryReference(pastedText) ? pastedText : null);
  }, []);

  const searchField = (
    <input
      type="search"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onPaste={handlePaste}
      placeholder="Filter, search GitHub, or paste owner/repo or a URL"
      aria-label="Find a repository"
      className="w-full rounded-sm border border-border-default bg-surface-elevated px-2 py-1.5 text-caption text-fg placeholder:text-fg-subtle focus:outline-hidden focus:ring-1 focus:ring-accent"
      data-testid="repository-tab-search"
    />
  );

  // Through this list the tab finds Delta's clones of a GitHub repository;
  // cached data from an earlier load still serves after a failed refetch.
  const knownRepositories: KnownRepositoriesState =
    repositoriesQuery.data !== undefined
      ? 'loaded'
      : repositoriesQuery.isError
        ? 'failed'
        : 'loading';

  const githubSection = (
    <GithubRepositorySection
      github={github}
      knownRepositories={knownRepositories}
      pickedSlug={pickedGithub ? githubSlug(pickedGithub) : null}
      onPick={handleGithubPick}
    />
  );

  if (repositoriesQuery.isLoading) {
    return (
      <div className="space-y-3" data-testid="repository-tab">
        {searchField}
        <Spinner label="Loading repositories…" />
        {githubSection}
      </div>
    );
  }

  if (repositoriesQuery.isError) {
    return (
      <div className="space-y-3" data-testid="repository-tab">
        {searchField}
        <div
          className="rounded-sm border border-danger/30 bg-danger/10 px-3 py-2 text-caption text-danger"
          data-testid="repository-tab-error"
          role="alert"
        >
          Could not load the repositories Delta knows. The Directory tab still
          works.
        </div>
        {githubSection}
      </div>
    );
  }

  if (repositories.length === 0) {
    return (
      <div className="space-y-3" data-testid="repository-tab">
        {searchField}
        <div
          className="rounded-md border border-dashed border-border-default bg-surface-elevated px-4 py-3 text-secondary text-fg-muted"
          data-testid="repository-tab-empty"
        >
          <p className="font-medium text-fg">No repositories yet.</p>
          <p className="mt-1 text-caption text-fg-subtle">
            Pick one on GitHub below, or start in a folder from the Directory
            tab.
          </p>
        </div>
        {githubSection}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="repository-tab">
      {searchField}
      <section className="space-y-1" data-testid="repository-tab-repos">
        <h3 className="text-caption font-semibold uppercase tracking-wide text-fg-subtle">
          Repositories
        </h3>
        {visibleRepositories.length === 0 && (
          <p className="text-caption text-fg-subtle">
            None of the repositories Delta knows match.
          </p>
        )}
        <ul className="space-y-0.5">
          {visibleRepositories.map((repo) => (
            <li key={repo.identity_key}>
              <RepoRow
                repo={repo}
                isSelected={selectedRepoKey === repo.identity_key}
                onSelect={() => handleRepoClick(repo)}
              />
            </li>
          ))}
        </ul>
      </section>

      {selectedRepo && (
        <section className="space-y-1" data-testid="repository-tab-clones">
          <h3 className="text-caption font-semibold uppercase tracking-wide text-fg-subtle">
            Clones
          </h3>
          <ul className="space-y-0.5">
            {selectedRepo.clones.map((clone) => {
              const isPicked = selectedPath === clone.path;
              return (
                <li key={clone.path}>
                  <button
                    type="button"
                    // Committing a clone stamps `directory` provenance (see
                    // `setNewSessionWorkdir`), which drops any PR pick — so at
                    // most one row reads as the active pick across the three
                    // tabs, and the worktree controls unlock.
                    onClick={() => setSelected(clone.path)}
                    aria-pressed={isPicked}
                    className={cn(
                      'flex w-full min-w-0 items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-caption hover:bg-surface-elevated-hover',
                      isPicked
                        ? 'bg-accent/10 text-accent ring-1 ring-accent-disabled'
                        : 'text-fg',
                    )}
                    title={clone.path}
                    data-testid="repository-tab-clone-row"
                    data-default={
                      clone.path === selectedRepo.recently_used_clone_path
                        ? 'true'
                        : 'false'
                    }
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-code">
                      {displayPath(clone.path, home)}
                    </span>
                    {clone.last_branch && (
                      <span
                        className="shrink-0 rounded-sm bg-surface-elevated px-1.5 py-0.5 font-mono text-code text-fg-subtle"
                        title={clone.last_branch}
                      >
                        {displayBranch(clone.last_branch)}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {githubSection}
    </div>
  );
}

interface RepoRowProps {
  repo: RepositoryEntry;
  isSelected: boolean;
  onSelect: () => void;
}

function RepoRow({ repo, isSelected, onSelect }: RepoRowProps) {
  // The identity_key falls back to the path when `origin` was unset — surface
  // that with a subtle pill so the entry is not mistaken for one of the
  // origin-deduplicated repos. A path-shaped key always starts with `/`.
  const isPathKey = repo.identity_key.startsWith(PATH_KEY_PREFIX);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isSelected}
      className={cn(
        'flex w-full min-w-0 items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left hover:bg-surface-elevated-hover',
        isSelected
          ? 'bg-accent/10 text-accent ring-1 ring-accent-disabled'
          : 'text-fg',
      )}
      data-testid="repository-tab-repo-row"
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-caption font-medium">{repo.display_name}</div>
        <div className="truncate font-mono text-code text-fg-subtle">
          {repo.identity_key}
        </div>
      </div>
      {isPathKey && (
        <span className="shrink-0 rounded-sm bg-surface-elevated px-1.5 py-0.5 text-caption uppercase tracking-wide text-fg-subtle">
          local
        </span>
      )}
      {repo.clones.length > 1 && (
        <span className="shrink-0 rounded-sm bg-surface-elevated px-1.5 py-0.5 text-caption text-fg-muted">
          {repo.clones.length} clones
        </span>
      )}
    </button>
  );
}
