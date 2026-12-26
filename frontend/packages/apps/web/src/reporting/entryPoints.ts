import { ApiError } from '@delta/api-client';
import { MutationCache, QueryCache } from '@tanstack/react-query';
import type { RootOptions } from 'react-dom/client';
import type { OperationName } from './failureReport';
import { reportError, wasReported, type Failure } from './report';

/*
 * Where failures that no code in the app caught arrive: React's root, the window,
 * and the query and mutation caches. Each is connected to the reporter once,
 * where the app starts (`main.tsx`, `createQueryClient`). One error can arrive
 * at several, so none reports an error that has been reported already.
 */

/** Report what an entry point received, unless it was reported already. */
function reportUnlessReported(operation: OperationName, failure: Failure): void {
  if (!wasReported(failure.caught)) {
    reportError(operation, failure);
  }
}

/** The options of React's root that report a crash no boundary caught. */
export const reactRootOptions: RootOptions = {
  onUncaughtError: (error, { componentStack }) =>
    reportUnlessReported('react.uncaught', {
      caught: error,
      details: { componentStack: componentStack ?? null },
    }),
  // The boundary that caught it reports it (`ErrorBoundary`'s `onError` is
  // required); by default React would write it to the console as well.
  onCaughtError: () => {},
};

/**
 * Browsers send this notice to `window` when a resize observer changed a size
 * again while handling one. The observer runs again on the next frame, so
 * nothing failed.
 */
const RESIZE_OBSERVER_NOTICE = /^ResizeObserver loop/;

/** Report the errors and rejections that nothing handled. */
export function reportWindowFailures(target: Window = window): void {
  target.addEventListener('error', ({ error, message, filename, lineno, colno }) => {
    if (RESIZE_OBSERVER_NOTICE.test(message)) {
      return;
    }
    // Without an error there is only where it happened: the browser gives
    // none for a script of another origin.
    reportUnlessReported(
      'window.error',
      error === null || error === undefined
        ? { details: { source: filename, line: lineno, column: colno } }
        : { caught: error },
    );
  });
  target.addEventListener('unhandledrejection', ({ reason }) =>
    reportUnlessReported('window.unhandled-rejection', { caught: reason }),
  );
}

/**
 * Report what a query or a mutation failed with. An `ApiError` is the server's
 * own answer: the server logs it when it is at fault, and features handle it
 * when it is not.
 *
 * The caches hear of a failure before the feature that asked. A feature that
 * reports it knows better what was being done, so it is given its turn first.
 */
function reportFromCache(operation: OperationName, failure: Failure): void {
  if (!(failure.caught instanceof ApiError)) {
    setTimeout(() => reportUnlessReported(operation, failure));
  }
}

/** The caches of a query client, reporting what fails in them. */
export function reportingCaches(): {
  queryCache: QueryCache;
  mutationCache: MutationCache;
} {
  return {
    queryCache: new QueryCache({
      onError: (error, { queryKey }) =>
        reportFromCache('query.fetch', {
          caught: error,
          // The kind of query; the rest of the key names what was asked for.
          details: { query: String(queryKey[0]) },
        }),
    }),
    mutationCache: new MutationCache({
      onError: (error) => reportFromCache('mutation.run', { caught: error }),
    }),
  };
}
