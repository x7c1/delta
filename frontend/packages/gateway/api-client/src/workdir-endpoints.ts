import type {
  GitBranchesResponse,
  GitRepoResponse,
  OpenCwdRequest,
  OpenPathRequest,
  OpenablePathResponse,
  WorkdirListResponse,
  WorkdirRecentResponse,
} from '@delta/wire-gen';
import { BoardEndpoints } from './board-endpoints';

/**
 * Working directories: browsing them for the new-session picker, what git
 * says about one, and opening one in an external tool.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class WorkdirEndpoints extends BoardEndpoints {
  /**
   * `GET /api/workdir/list` — one level of a directory browse for the
   * new-session working-directory picker: the listed `path`, its `parent`
   * (`null` at a filesystem root), and its immediate subdirectories. Omitting
   * `path` lists `$HOME`. Dot-directories are hidden unless `includeHidden`
   * is set (sent as `hidden=true`). A missing/non-directory path is `400`, a
   * permission denial `403` — both surface as {@link ApiError}.
   */
  getWorkdirList(
    path?: string,
    includeHidden = false,
  ): Promise<WorkdirListResponse> {
    // `request()` has no query-string helper, so build it manually with the
    // same encodeURIComponent style as `getSessions`.
    const query: string[] = [];
    if (path !== undefined) {
      query.push(`path=${encodeURIComponent(path)}`);
    }
    if (includeHidden) {
      query.push('hidden=true');
    }
    const suffix = query.length > 0 ? `?${query.join('&')}` : '';
    return this.request<WorkdirListResponse>(`/api/workdir/list${suffix}`);
  }

  /**
   * `GET /api/workdir/recent` — recently-used working directories, most-recent
   * first, for the new-session picker's "Recent" list.
   */
  getWorkdirRecent(): Promise<WorkdirRecentResponse> {
    return this.request<WorkdirRecentResponse>('/api/workdir/recent');
  }

  /**
   * `GET /api/workdir/git` — whether a directory is inside a git repository.
   * `repo_root` is `null` when it is not, and `default_branch` carries the
   * repository's default branch short name when known. Computed without any
   * network access, so it is cheap enough to run as soon as a directory is
   * selected (used to decide whether to offer the worktree option). The picker
   * builds the query string with the same `encodeURIComponent` style as
   * {@link getWorkdirList}.
   *
   * A non-git path is NOT an error — it answers `repo_root: null`. The one
   * failure is a blank `path` (the server trims before checking), which is a
   * `400` surfaced as {@link ApiError}.
   */
  getGitRepoInfo(path: string): Promise<GitRepoResponse> {
    return this.request<GitRepoResponse>(
      `/api/workdir/git?path=${encodeURIComponent(path)}`,
    );
  }

  /**
   * `GET /api/workdir/git/branches` — the remote branches of the repository
   * containing `path`, reflecting a fresh `git fetch` (so it is slow-ish; call
   * it lazily, only when the user opens the remote-branch picker). A non-git
   * path is a `400`, and so is a blank one (the server trims before checking);
   * both are surfaced as {@link ApiError}.
   */
  getGitBranches(path: string): Promise<GitBranchesResponse> {
    return this.request<GitBranchesResponse>(
      `/api/workdir/git/branches?path=${encodeURIComponent(path)}`,
    );
  }

  /**
   * `POST /api/open-cwd` — launch an external tool (currently only VS Code)
   * against a session's cwd. The request `path` must be a path Delta has
   * already surfaced (a `session.cwd`, `session.requested_workdir`, or
   * `message.cwd`); the server rejects anything else with a `400`
   * (`open_cwd_path_not_allowed`) so a hand-crafted request cannot point the
   * editor at an arbitrary directory. `handler` selects which tool to
   * launch; omit for the default (`vscode`). A `500` may report a stable
   * code — `open_cwd_command_not_found` when the tool binary is missing
   * from `PATH`, or `open_cwd_spawn_failed` for any other spawn error.
   * Success is `204 No Content`; the browser shows no toast on success.
   */
  openCwd(body: OpenCwdRequest): Promise<void> {
    return this.requestNoContent('/api/open-cwd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `GET /api/open-path` — whether {@link openPath} would open the path: `false`
   * when nothing is there, or opening it could run it.
   */
  getOpenablePath({ path, base }: OpenPathRequest): Promise<OpenablePathResponse> {
    const query = new URLSearchParams({ path });
    if (base !== null) {
      query.set('base', base);
    }
    return this.request<OpenablePathResponse>(`/api/open-path?${query}`);
  }

  /**
   * `POST /api/open-path` — open a file or directory a reply names with the
   * default application of the machine the server runs on. A `400` with
   * `open_path_not_openable` refuses it; a failing opener answers with the `500`
   * codes of {@link openCwd}.
   */
  openPath(body: OpenPathRequest): Promise<void> {
    return this.requestNoContent('/api/open-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
}
