import type {
  LatestReleaseResponse,
  UpdateDownload,
  UpdateInstall,
  VersionResponse,
} from '@delta/wire-gen';
import { PromptTemplateEndpoints } from './prompt-template-endpoints';

/**
 * The running version and updating to a newer release.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class ReleaseEndpoints extends PromptTemplateEndpoints {
  /**
   * `GET /api/version` — the Delta workspace version string for the navigator
   * footer. Pre-formatted server-side (`v0.2.1` or, on local builds,
   * `v0.2.1+dev.<sha>`), so the browser renders it verbatim.
   */
  getVersion(): Promise<VersionResponse> {
    return this.request<VersionResponse>('/api/version');
  }

  /**
   * `GET /api/latest-release` — a published release newer than the running
   * server, from its last background check of GitHub's releases. `newer` is
   * `null` whenever there is nothing to tell (not checked yet, up to date,
   * check turned off, or every check so far failed). Also says what the
   * footer may offer next to it and how its download is going.
   */
  getLatestRelease(): Promise<LatestReleaseResponse> {
    return this.request<LatestReleaseResponse>('/api/latest-release');
  }

  /**
   * `POST /api/latest-release/download` — start downloading the newer
   * release in the background (desktop release builds only), or join the
   * download already running, or report it ready. `409` with an `update_*`
   * code when the server refuses.
   */
  downloadLatestRelease(): Promise<UpdateDownload> {
    return this.request<UpdateDownload>('/api/latest-release/download', {
      method: 'POST',
    });
  }

  /**
   * `POST /api/latest-release/install` — start installing the ready download
   * of the newer release in the background (Linux desktop release builds
   * only; the system asks for an administrator's password), or join the
   * install already running, or report it installed. `409` with an
   * `update_*` code when the server refuses.
   */
  installLatestRelease(): Promise<UpdateInstall> {
    return this.request<UpdateInstall>('/api/latest-release/install', {
      method: 'POST',
    });
  }

  /**
   * `POST /api/latest-release/restart` — restart the desktop app into the
   * installed update (204); the page loses its server right after.
   * `409` `update_not_installed` when nothing is installed yet.
   */
  restartLatestRelease(): Promise<void> {
    return this.requestNoContent('/api/latest-release/restart', {
      method: 'POST',
    });
  }
}
