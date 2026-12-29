import type {
  DeleteSnapshotRequest,
  EraseResponse,
  PrunePreviewResponse,
  PruneSessionsRequest,
  PruneSessionsResponse,
  RemoveWorktreeRequest,
  StorageDeltaClonesResponse,
  StorageResponse,
  StorageWorktreesResponse,
} from '@delta/wire-gen';
import { ReleaseEndpoints } from './release-endpoints';

/**
 * Where the server keeps its files, and removing what it no longer needs.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class StorageEndpoints extends ReleaseEndpoints {
  /**
   * `GET /api/storage` — where the running server keeps its files: the data
   * directory and every path derived from it, the worktree base, the
   * transcript root and the tmux socket name, with the database's and its
   * snapshots' sizes read at request time. Never carries a secret.
   */
  getStorage(): Promise<StorageResponse> {
    return this.request<StorageResponse>('/api/storage');
  }

  /**
   * `GET /api/storage/worktrees` — every directory under the worktree base,
   * with whether a listed session still works in it (`in_use`), the repository
   * git reports for it, and whether it has uncommitted or untracked changes
   * (`repo_root` and `dirty` are `null` when git no longer knows it).
   */
  getStorageWorktrees(): Promise<StorageWorktreesResponse> {
    return this.request<StorageWorktreesResponse>('/api/storage/worktrees');
  }

  /**
   * `GET /api/storage/delta-clones` — every clone under Delta's home, sorted
   * by path, with what erasing everything would do to it: `kept_reason` is
   * `null` for a clone erasing removes, and says why for one it keeps (it
   * holds work, or git could not check it, `detail` then carrying the error).
   */
  getStorageDeltaClones(): Promise<StorageDeltaClonesResponse> {
    return this.request<StorageDeltaClonesResponse>('/api/storage/delta-clones');
  }

  /**
   * `DELETE /api/storage/worktrees` — remove one directory under the worktree
   * base that no listed session works in (204). Without `force` a dirty
   * worktree, or one git no longer knows, is refused with a `409` carrying
   * `worktree_dirty` / `worktree_not_registered`; with it, what is in the
   * directory is lost.
   */
  removeStorageWorktree(body: RemoveWorktreeRequest): Promise<void> {
    return this.requestNoContent('/api/storage/worktrees', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `DELETE /api/storage/snapshots` — delete one of the migration snapshots
   * `GET /api/storage` lists (204). Any other path is a `404`.
   */
  deleteSnapshot(body: DeleteSnapshotRequest): Promise<void> {
    return this.requestNoContent('/api/storage/snapshots', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `POST /api/storage/erase` — erase everything this Delta created on the
   * machine that holds no work, and stop the server. Answers with what was
   * removed and what was kept; `409 erase_in_progress` while an erase runs.
   */
  eraseEverything(): Promise<EraseResponse> {
    return this.request<EraseResponse>('/api/storage/erase', { method: 'POST' });
  }

  /**
   * `GET /api/sessions/prune` — the closed sessions
   * {@link pruneSessions} would remove now for the same criteria, without
   * removing anything. Open and still-starting sessions are never counted.
   * `statuses` omitted means both.
   */
  previewPruneSessions(
    criteria: PruneSessionsRequest,
  ): Promise<PrunePreviewResponse> {
    const query = [`older_than_days=${encodeURIComponent(criteria.older_than_days)}`];
    if (criteria.statuses !== undefined) {
      query.push(`statuses=${encodeURIComponent(criteria.statuses.join(','))}`);
    }
    return this.request<PrunePreviewResponse>(
      `/api/sessions/prune?${query.join('&')}`,
    );
  }

  /**
   * `POST /api/sessions/prune` — remove every closed session whose most recent
   * activity is at least `older_than_days` days old and that ended one of the
   * `statuses` ways, each as {@link deleteSession} removes one. Reports how
   * many were removed, the ones skipped and why, and the worktrees, branches
   * and trust entries the removed sessions kept on disk.
   */
  pruneSessions(body: PruneSessionsRequest): Promise<PruneSessionsResponse> {
    return this.request<PruneSessionsResponse>('/api/sessions/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
}
