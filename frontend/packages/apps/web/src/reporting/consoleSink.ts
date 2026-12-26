import type { FailureReport } from './failureReport';

/** Write a report to the console: the one place the app does so. */
export function consoleSink({
  level,
  operation,
  error,
  details,
}: FailureReport): void {
  const write = level === 'error' ? console.error : console.warn;
  write(`[${operation}]`, error, ...(details === undefined ? [] : [details]));
}
