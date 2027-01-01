import type { SessionId, ThreadId } from '@delta/model';

/**
 * TanStack Query keys for the REST surface. Centralised here so both the query
 * hooks and the WebSocket-driven cache patchers address the same cache entries.
 */
export const queryKeys = {
  /** The full session list (`GET /api/sessions`). */
  sessions: ['sessions'] as const,
  /** A single session's thread tree (`GET /api/sessions/{id}/threads`). */
  sessionThreads: (sessionId: SessionId) =>
    ['session-threads', sessionId] as const,
  /** Placeholder key used while no session is focused (query disabled). */
  sessionThreadsNone: ['session-threads', 'none'] as const,
  /** A single session's open sends (`GET /api/sessions/{id}/sends`). */
  sessionSends: (sessionId: SessionId) => ['session-sends', sessionId] as const,
  /** Placeholder key used while no session is focused (query disabled). */
  sessionSendsNone: ['session-sends', 'none'] as const,
  /** A session's board files (`GET /api/sessions/{id}/boards`). */
  sessionBoards: (sessionId: SessionId) =>
    ['session-boards', sessionId] as const,
  /** Placeholder key used while no session is focused (query disabled). */
  sessionBoardsNone: ['session-boards', 'none'] as const,
  /**
   * One board of a session (`GET /api/sessions/{id}/board?path=`), keyed by
   * its path relative to the session's working directory.
   */
  sessionBoard: (sessionId: SessionId, path: string) =>
    ['session-board', sessionId, path] as const,
  /** Placeholder key used while no board is chosen (query disabled). */
  sessionBoardNone: ['session-board', 'none'] as const,
  /**
   * Everything cached of the discussions on one board of a session, keyed
   * by the board's path: the prefix of {@link
   * queryKeys.sessionBoardDiscussions} and {@link
   * queryKeys.sessionBoardDiscussion}, which a `board_comments_changed` event
   * invalidates together.
   */
  sessionBoardComments: (sessionId: SessionId, path: string) =>
    ['session-board-comments', sessionId, path] as const,
  /** The discussions of a board (`GET /api/sessions/{id}/board/discussions?path=`). */
  sessionBoardDiscussions: (sessionId: SessionId, path: string) =>
    ['session-board-comments', sessionId, path, 'discussions'] as const,
  /** Placeholder key used while no board is chosen (query disabled). */
  sessionBoardDiscussionsNone: ['session-board-comments', 'none', 'discussions'] as const,
  /**
   * One discussion of a board with all its comments
   * (`GET /api/sessions/{id}/board/discussions/{discussion_id}?path=`).
   */
  sessionBoardDiscussion: (sessionId: SessionId, path: string, discussionId: string) =>
    ['session-board-comments', sessionId, path, 'discussion', discussionId] as const,
  /** Placeholder key used while no discussion is chosen (query disabled). */
  sessionBoardDiscussionNone: ['session-board-comments', 'none', 'discussion'] as const,
  messages: (threadId: ThreadId) => ['messages', threadId] as const,
  /** Placeholder key used while no thread is selected (query disabled). */
  messagesNone: ['messages', 'none'] as const,
  /**
   * One level of the working-directory browse (`GET /api/workdir/list`). A
   * `null` path means "the server default ($HOME)", keyed distinctly from any
   * concrete path so descending into and back out of it stays cache-stable.
   * `includeHidden` keys the listing with dot-directories separately from the
   * default one, so flipping the picker's "Show hidden" toggle never serves
   * the other listing from cache.
   */
  workdirList: (path: string | null, includeHidden = false) =>
    [
      'workdir-list',
      path ?? 'default',
      includeHidden ? 'with-hidden' : 'without-hidden',
    ] as const,
  /** Recently-used working directories (`GET /api/workdir/recent`). */
  workdirRecent: ['workdir-recent'] as const,
  /** Registered repositories (`GET /api/repositories`) for the Repository tab. */
  repositories: ['repositories'] as const,
  /**
   * Open pull requests for the new-session PR tab
   * (`GET /api/prs?lens=…`), one cache entry per lens so flipping
   * between the two sections does not invalidate the other.
   */
  pullRequests: (lens: 'reviewer' | 'author') =>
    ['pull-requests', lens] as const,
  /**
   * The account's recent GitHub repositories
   * (`GET /api/github/repositories`) for the Repository tab.
   */
  githubRepositories: ['github-repositories'] as const,
  /**
   * A GitHub repository search (`GET /api/github/repositories/search`), keyed
   * by the text searched for.
   */
  githubRepositorySearch: (text: string) =>
    ['github-repositories', 'search', text] as const,
  /**
   * A GitHub repository looked up by name
   * (`GET /api/github/repositories/lookup`), keyed by the text looked up.
   */
  githubRepositoryLookup: (repository: string) =>
    ['github-repositories', 'lookup', repository] as const,
  /**
   * Whether a selected directory is a git repository (`GET /api/workdir/git`),
   * keyed by the queried path so each selection caches independently.
   */
  gitRepoInfo: (path: string) => ['git-repo-info', path] as const,
  /**
   * A repository's remote branches (`GET /api/workdir/git/branches`), keyed by
   * the queried path. Fetched lazily (it performs a `git fetch`).
   */
  gitBranches: (path: string) => ['git-branches', path] as const,
  /** Whether a path a reply names can be opened (`GET /api/open-path`). */
  openablePath: (path: string, base: string | null) =>
    ['openable-path', path, base] as const,
  /** The registered launch options (`GET /api/launch-options`). */
  launchOptions: ['launch-options'] as const,
  /**
   * The registered prompt templates (`GET /api/prompt-templates`). A single
   * global entry: templates are provider-independent, so there is nothing to
   * key them by.
   */
  promptTemplates: ['prompt-templates'] as const,
  /** The registered clone roots (`GET /api/clone-roots`). */
  cloneRoots: ['clone-roots'] as const,
  /** The Delta workspace version (`GET /api/version`) for the navigator footer. */
  version: ['version'] as const,
  /** A newer published release (`GET /api/latest-release`) for the navigator footer. */
  latestRelease: ['latest-release'] as const,
  /** Where the server keeps its files (`GET /api/storage`), for Settings → Storage. */
  storage: ['storage'] as const,
  /** The directories under the worktree base (`GET /api/storage/worktrees`). */
  storageWorktrees: ['storage-worktrees'] as const,
  /** Delta's clones under its home (`GET /api/storage/delta-clones`). */
  storageDeltaClones: ['storage-delta-clones'] as const,
  /** The sizes of Delta's clones (`GET /api/storage/delta-clones/sizes`). */
  storageDeltaCloneSizes: ['storage-delta-clone-sizes'] as const,
  /**
   * The bulk session removal's preview (`GET /api/sessions/prune`), keyed by
   * its criteria. {@link queryKeys.prunePreviewAll} prefixes every entry, for
   * invalidating them all at once.
   */
  prunePreview: (olderThanDays: number, statuses: readonly string[]) =>
    ['prune-preview', olderThanDays, statuses.join(',')] as const,
  /** Prefix of every {@link queryKeys.prunePreview} entry. */
  prunePreviewAll: ['prune-preview'] as const,
  /**
   * Per-provider launch availability (`GET /api/providers`) for the new-session
   * selector. A single cache entry: the answer is host-level, not per-session.
   */
  providers: ['providers'] as const,
};
