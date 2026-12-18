import type {
  CreateLaunchOptionRequest,
  LaunchOption,
  LaunchOptionsResponse,
  ProvidersResponse,
  UpdateLaunchOptionRequest,
} from '@delta/wire-gen';
import { RepositoryEndpoints } from './repository-endpoints';

/**
 * What a new session can be launched with: the launch options and which
 * providers are available.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class LaunchOptionEndpoints extends RepositoryEndpoints {
  /**
   * `GET /api/launch-options` — the registered launch options for the settings
   * screen to manage: the rows Delta ships first, in its declared-catalog
   * order, then the ones the user registered, newest first. Each row's
   * `builtin` flag tells the two apart; a built-in cannot be deleted (see
   * {@link deleteLaunchOption}).
   */
  getLaunchOptions(): Promise<LaunchOptionsResponse> {
    return this.request<LaunchOptionsResponse>('/api/launch-options');
  }

  /**
   * `POST /api/launch-options` — register a custom launch option. `name` (the
   * flag) is required; `label` and `value` are optional. A blank `name` is a
   * `400`, surfaced as {@link ApiError}. Returns the created record.
   */
  createLaunchOption(
    body: CreateLaunchOptionRequest,
  ): Promise<LaunchOption> {
    return this.request<LaunchOption>('/api/launch-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `PATCH /api/launch-options/{id}` — set a launch option's `default_enabled`
   * flag in place (id and `created_at` are preserved). An unknown id is a `404`,
   * surfaced as {@link ApiError}. Returns the updated record.
   *
   * Works on a row Delta ships too: `default_enabled` is the one field of a
   * built-in that is the user's to set.
   */
  updateLaunchOption(
    id: number,
    body: UpdateLaunchOptionRequest,
  ): Promise<LaunchOption> {
    return this.request<LaunchOption>(`/api/launch-options/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `DELETE /api/launch-options/{id}` — remove a registered launch option
   * (204). Deleting an unknown id is a no-op, so this is idempotent.
   *
   * A row Delta ships (`builtin: true`) is refused with a `409`, surfaced as an
   * {@link ApiError}: the declared catalog owns those rows. The Settings list
   * renders no delete control on them, so this only answers a stale list.
   */
  deleteLaunchOption(id: number): Promise<void> {
    return this.requestNoContent(`/api/launch-options/${id}`, {
      method: 'DELETE',
    });
  }

  /**
   * `GET /api/providers` — per-provider launch availability for the new-session
   * selector. Each entry reports whether that provider's launch binary is
   * present on the server host (`available`), with a `detail` reason when it is
   * not. Always 200: a missing binary is reported in-band as `available: false`,
   * never as an error.
   */
  getProviders(): Promise<ProvidersResponse> {
    return this.request<ProvidersResponse>('/api/providers');
  }
}
