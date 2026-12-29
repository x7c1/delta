import { useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  useGithubRepositoriesQuery,
  useGithubRepositoryLookupQuery,
  useGithubRepositorySearchQuery,
} from '@delta/api-client';
import type { GithubRepository } from '@delta/wire-gen';
import { useApiClient } from '../../../data/apiContext';

/** How long typing has to stop before the text is searched for on GitHub. */
export const GITHUB_SEARCH_DEBOUNCE_MS = 300;

/** A repository's `owner/name`. */
export function githubSlug(repository: { owner: string; name: string }): string {
  return `${repository.owner}/${repository.name}`;
}

/**
 * The identity key Delta's known repositories carry for a GitHub repository
 * (`github.com/<owner>/<name>`), lowercased, since GitHub names are matched
 * whatever their case.
 */
export function githubIdentityKey(repository: { owner: string; name: string }): string {
  return `github.com/${githubSlug(repository)}`.toLowerCase();
}

/**
 * Whether `text` names one repository — `owner/repo`, or a GitHub URL with or
 * without the scheme, a `.git` suffix or a trailing path — the forms the
 * server's lookup reads. Only a URL may carry a trailing path: the server
 * refuses `owner/repo/…` written without the host, so it is not looked up;
 * nor is a part the server does not take as a name (see
 * {@link isStartableName}). What the server accepts is the authority; this
 * only decides whether a paste is worth looking up.
 */
export function looksLikeRepositoryReference(text: string): boolean {
  const trimmed = text.trim();
  const match = isGithubUrl(trimmed)
    ? /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#]+)\/([^/?#]+)(?:[/?#].*)?$/i.exec(
        trimmed,
      )
    : /^([^/?#]+)\/([^/?#]+)(?:[?#][^/]*)?$/.exec(trimmed);
  return (
    match !== null &&
    isStartableName(match[1]) &&
    isStartableName(match[2].replace(/\.git$/, ''))
  );
}

/**
 * Whether Delta takes `name` as a GitHub owner or repository name: ASCII
 * letters, digits, `.`, `_` and `-`, not beginning with `-`, and not `.`, `..`
 * or `.git` — the rule the server applies to a lookup and to a `repository`
 * send alike. A leading `.` is taken (an organization's `.github`); a
 * repository GitHub lists under a name Delta does not take cannot be picked.
 */
export function isStartableName(name: string): boolean {
  return (
    /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/.test(name) &&
    name !== '.' &&
    name !== '..' &&
    name.toLowerCase() !== '.git'
  );
}

/** Whether `text` is a GitHub URL (rather than `owner/repo` or a name). */
function isGithubUrl(text: string): boolean {
  return /^(?:https?:\/\/)?(?:www\.)?github\.com\//i.test(text.trim());
}

/** `value`, once it has stopped changing for `delayMs`. */
function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/** What the GitHub part of the Repository tab shows. */
export interface GithubRepositoryRows {
  /**
   * The rows: a repository looked up by name first, then the search's
   * matches, then the recent repositories, without duplicates, without the
   * repositories Delta already lists (`knownKeys`), and narrowed to those
   * matching the typed text as it is typed.
   */
  rows: GithubRepository[];
  /** The recent repositories have not arrived yet. */
  loading: boolean;
  /**
   * GitHub is being asked about the typed text: typing has not stopped long
   * enough for the search yet, or the search or the lookup is on its way.
   */
  searching: boolean;
  /** Asking GitHub failed (the recent list, or the search). */
  failed: boolean;
  /** `gh` is missing or not logged in. */
  ghUnavailable: boolean;
  /**
   * Ask the server again whether `gh` is there and logged in: it checks again
   * on every request until it is, so a `gh` installed or logged in since is
   * found without restarting Delta.
   */
  recheckGh: () => void;
  /** A request that checks `gh` again is on its way. */
  checkingGh: boolean;
  /**
   * GitHub has more than shown: more matches for the search (suggest typing
   * more), or more recent repositories than listed (suggest typing to search);
   * `null` when it has not.
   */
  more: 'search' | 'recent' | null;
  /** The repository looked up by name, when GitHub does not show it. */
  notFound: string | null;
  /** Looking a repository up failed for another reason. */
  lookupFailed: boolean;
  /**
   * Ask GitHub again for what failed (the recent list, the search, the
   * lookup); none of them retries on its own.
   */
  retry: () => void;
}

/**
 * The GitHub side of the Repository tab: the account's recent repositories,
 * fetched in the background as the tab opens; a search for `text` once typing
 * has stopped for {@link GITHUB_SEARCH_DEBOUNCE_MS}; and a lookup of a
 * repository named by `owner/repo` or URL (`pasted`, or a URL typed), so one
 * outside the account's scope can still be offered.
 */
export function useGithubRepositoryRows(
  text: string,
  pasted: string | null,
  knownKeys: ReadonlySet<string>,
): GithubRepositoryRows {
  const client = useApiClient();
  const trimmed = text.trim();
  const settled = useDebounced(trimmed, GITHUB_SEARCH_DEBOUNCE_MS);
  const recentQuery = useGithubRepositoriesQuery(client, true);
  const ghUnavailable = recentQuery.data?.gh_available === false;
  // A URL is not a name to search for; it is looked up instead.
  const searchText =
    settled.length > 0 && !isGithubUrl(settled) && !ghUnavailable ? settled : null;
  const searchQuery = useGithubRepositorySearchQuery(client, searchText);
  // A pasted reference is looked up at once; a URL typed, once typing stops.
  const lookupText =
    ghUnavailable
      ? null
      : pasted !== null && pasted === trimmed
        ? pasted
        : isGithubUrl(settled) && looksLikeRepositoryReference(settled)
          ? settled
          : null;
  const lookupQuery = useGithubRepositoryLookupQuery(client, lookupText);

  const rows = useMemo(() => {
    const needle = trimmed.toLowerCase();
    const seen = new Set(knownKeys);
    const result: GithubRepository[] = [];
    const add = (repository: GithubRepository, filtered: boolean) => {
      const key = githubIdentityKey(repository);
      if (seen.has(key)) {
        return;
      }
      if (filtered && !githubSlug(repository).toLowerCase().includes(needle)) {
        return;
      }
      seen.add(key);
      result.push(repository);
    };
    const looked = lookupText !== null ? lookupQuery.data?.repository : undefined;
    if (looked) {
      add(looked, false);
    }
    const filtered = needle.length > 0;
    if (searchText !== null) {
      for (const repository of searchQuery.data?.repositories ?? []) {
        add(repository, filtered);
      }
    }
    for (const repository of recentQuery.data?.repositories ?? []) {
      add(repository, filtered);
    }
    return result;
  }, [
    trimmed,
    knownKeys,
    lookupText,
    lookupQuery.data,
    searchText,
    searchQuery.data,
    recentQuery.data,
  ]);

  const lookupError = lookupText !== null ? lookupQuery.error : null;
  const notFound =
    lookupError instanceof ApiError &&
    lookupError.code === 'github_repository_not_found'
      ? lookupText
      : null;
  const searchFailed = searchText !== null && searchQuery.isError;
  const lookupFailed = lookupError !== null && notFound === null;
  return {
    rows,
    loading: recentQuery.isLoading,
    // Typing that has not settled yet counts as searching, so the section
    // does not say nothing matches before GitHub has been asked.
    searching:
      !ghUnavailable &&
      ((trimmed.length > 0 && trimmed !== settled) ||
        (searchText !== null && searchQuery.isFetching) ||
        (lookupText !== null && lookupQuery.isFetching)),
    failed: recentQuery.isError || searchFailed,
    ghUnavailable,
    recheckGh: () => {
      void recentQuery.refetch();
    },
    checkingGh: recentQuery.isFetching,
    more:
      searchText !== null
        ? searchText === trimmed && searchQuery.data?.has_more
          ? 'search'
          : null
        : trimmed.length === 0 && recentQuery.data?.has_more
          ? 'recent'
          : null,
    notFound,
    lookupFailed,
    retry: () => {
      if (recentQuery.isError) {
        void recentQuery.refetch();
      }
      if (searchFailed) {
        void searchQuery.refetch();
      }
      if (lookupFailed) {
        void lookupQuery.refetch();
      }
    },
  };
}
