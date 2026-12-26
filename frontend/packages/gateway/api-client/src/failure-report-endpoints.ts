import type { FailureReportRequest } from '@delta/wire-gen';
import { StorageEndpoints } from './storage-endpoints';

/**
 * Telling the server's log about failures in the page.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class FailureReportEndpoints extends StorageEndpoints {
  /**
   * `POST /api/failure-reports` — write one line to the server's log about a
   * failure in the page (204). The server cuts every text to a length.
   */
  reportFailure(report: FailureReportRequest): Promise<void> {
    return this.requestNoContent('/api/failure-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
    });
  }
}
