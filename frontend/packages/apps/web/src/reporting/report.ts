import { consoleSink } from './consoleSink';
import { serverSink } from './serverSink';
import type {
  FailureDetails,
  FailureReport,
  OperationName,
  ReportSink,
} from './failureReport';

const sinks: readonly ReportSink[] = [consoleSink, serverSink];

/** The objects reported so far; see {@link wasReported}. */
const reported = new WeakSet<object>();

/**
 * Whether `caught` was reported already. A thrown value that is not an object
 * has no identity to tell by, so it never was.
 */
export function wasReported(caught: unknown): boolean {
  return typeof caught === 'object' && caught !== null && reported.has(caught);
}

/** What a caller knows about a failure besides the operation. */
export interface Failure {
  /**
   * What was caught, as it was caught. Leave it out when the failure was
   * noticed without anything being thrown.
   */
  caught?: unknown;
  details?: FailureDetails;
}

/** Report that `operation` failed. */
export function reportError(operation: OperationName, failure: Failure = {}): void {
  send('error', operation, failure, reportError);
}

/** Report something wrong in `operation` that the app carries on from. */
export function reportWarning(operation: OperationName, failure: Failure = {}): void {
  send('warning', operation, failure, reportWarning);
}

function send(
  level: FailureReport['level'],
  operation: OperationName,
  failure: Failure,
  reporter: (operation: OperationName, failure?: Failure) => void,
): void {
  if (typeof failure.caught === 'object' && failure.caught !== null) {
    reported.add(failure.caught);
  }
  const report: FailureReport = {
    level,
    operation,
    error: errorOf(operation, failure, reporter),
    ...(failure.details !== undefined && { details: failure.details }),
  };
  for (const sink of sinks) {
    sink(report);
  }
}

/**
 * The caught `Error` itself, or one made here: around a caught value that is
 * not an `Error`, or for a report with nothing caught. The browser's tools
 * attribute a console call to the sink, so the stack is what says where the
 * report came from; it starts at the caller of `reporter`.
 */
function errorOf(
  operation: OperationName,
  failure: Failure,
  reporter: (operation: OperationName, failure?: Failure) => void,
): Error {
  if (failure.caught instanceof Error) {
    return failure.caught;
  }
  const error =
    'caught' in failure
      ? new Error(`${operation}: something other than an Error was thrown`, {
          cause: failure.caught,
        })
      : new Error(operation);
  // Not in every engine; without it the stack starts with the reporter's frames.
  const { captureStackTrace } = Error as {
    captureStackTrace?: (target: Error, above: unknown) => void;
  };
  captureStackTrace?.(error, reporter);
  return error;
}
