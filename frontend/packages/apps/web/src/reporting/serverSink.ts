import { ApiClient } from '@delta/api-client';
import { apiBaseUrl, authToken, isMockMode } from '../config';
import { createServerSink, type SendReport } from './createServerSink';
import type { FailureReport } from './failureReport';

/**
 * Sends with the token the page holds now. Its client tells nobody of a `401`:
 * the app's own client does, on the next thing the app asks for.
 */
function connection(): SendReport | null {
  const token = authToken();
  if (token === '') {
    return null;
  }
  const client = new ApiClient({ baseUrl: apiBaseUrl(), token });
  return (report) => client.reportFailure(report);
}

const sink = createServerSink({ connection, pageBuild: __DELTA_PAGE_BUILD__ });

/** Send a report to the server's log. In mock mode there is no server. */
export function serverSink(report: FailureReport): void {
  if (!isMockMode()) {
    sink.report(report);
  }
}

/** Send the reports made before the page had a token, once it has one. */
export function sendHeldReports(): void {
  sink.sendHeld();
}
