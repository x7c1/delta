/**
 * What was being done when a failure happened, as a fixed name to search
 * reports for. It stays the same when the code moves or a build is minified.
 */
export type OperationName =
  | 'app.startup'
  | 'auth.exchange'
  | 'auth.store-token'
  | 'board.edit'
  | 'board.history'
  | 'board.history-base'
  | 'board.layout'
  | 'board.layout-read'
  | 'board.layout-save'
  | 'board.layout-timeout'
  | 'board.redo'
  | 'board.undo'
  | 'board.write'
  | 'comms.frame'
  | 'launch-trust.check'
  | 'mutation.run'
  | 'permission.decide'
  | 'query.fetch'
  | 'react.uncaught'
  | 'reporting.dropped'
  | 'window.error'
  | 'window.unhandled-rejection'
  | RegionName;

/** A region of the screen, as `RegionFrame` reports its crashes. */
export type RegionName =
  | 'region.app'
  | 'region.board'
  | 'region.board-drawing'
  | 'region.comms'
  | 'region.conversation'
  | 'region.launch-trust'
  | 'region.new-session-tab'
  | 'region.notifications'
  | 'region.session-list'
  | 'region.settings'
  | 'region.settings-category'
  | 'region.terminal';

/** Short facts about a failure, such as a board's path or a count. */
export type FailureDetails = Readonly<
  Record<string, string | number | boolean | null>
>;

/** A failure as a sink receives it. */
export interface FailureReport {
  level: 'error' | 'warning';
  operation: OperationName;
  /** The error itself, so its `stack` and `cause` reach the sink. */
  error: Error;
  details?: FailureDetails;
}

export type ReportSink = (report: FailureReport) => void;
