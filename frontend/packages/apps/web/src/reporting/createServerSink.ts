import type { FailureReportRequest } from '@delta/wire-gen';
import type { FailureReport, ReportSink } from './failureReport';
import { failureReportBody } from './failureReportBody';

/**
 * The length of a window, in which repeats are only counted and the number of
 * reports sent is limited.
 */
export const WINDOW_MS = 60_000;

/** The most reports sent in one window. */
export const MAX_PER_WINDOW = 30;

/** The most reports held while the page has no token. */
export const MAX_HELD = 20;

/** Sends one report to the server. */
export type SendReport = (report: FailureReportRequest) => Promise<void>;

export interface ServerSinkOptions {
  /** How to send a report now, or `null` while the page has no token. */
  connection: () => SendReport | null;
  /** The version string the page was built as. */
  pageBuild: string;
}

export interface ServerSink {
  report: ReportSink;
  /** Send what was reported before the page had a token, now that it has one. */
  sendHeld: () => void;
}

/** What was admitted since the window opened. */
interface SendWindow {
  /** Each failure sent, by {@link identity}, with its repeats since. */
  sent: Map<string, { body: FailureReportRequest; repeats: number }>;
  /** Failures not sent because the window was full. */
  dropped: number;
}

/**
 * The sink that sends reports to the server's log.
 *
 * A failure is sent when it happens. The same failure again within the minute
 * is only counted, and the count is sent when the minute is over; past
 * {@link MAX_PER_WINDOW} different ones, the rest of the minute's are dropped
 * and the number dropped is sent. A send that fails is dropped, neither
 * retried nor reported: a report about it would fail the same way.
 */
export function createServerSink({ connection, pageBuild }: ServerSinkOptions): ServerSink {
  let open: SendWindow | null = null;
  const held = new Map<string, FailureReportRequest>();
  let droppedWhileHeld = 0;

  function openWindow(): SendWindow {
    if (open === null) {
      open = { sent: new Map(), dropped: 0 };
      setTimeout(closeWindow, WINDOW_MS);
    }
    return open;
  }

  function closeWindow(): void {
    const closed = open;
    open = null;
    if (closed === null) {
      return;
    }
    // First, so that the repeats cannot fill the window before it.
    admitDropped(closed.dropped);
    for (const { body, repeats } of closed.sent.values()) {
      if (repeats > 0) {
        admit({ ...body, count: repeats });
      }
    }
  }

  function admit(body: FailureReportRequest): void {
    const current = openWindow();
    const key = identity(body);
    const same = current.sent.get(key);
    if (same !== undefined) {
      same.repeats += body.count;
    } else if (current.sent.size >= MAX_PER_WINDOW) {
      current.dropped += body.count;
    } else {
      current.sent.set(key, { body, repeats: 0 });
      void post(body);
    }
  }

  function admitDropped(count: number): void {
    if (count > 0) {
      admit({
        level: 'warning',
        operation: 'reporting.dropped' satisfies FailureReport['operation'],
        message: `${count} failures were not reported: there were too many`,
        stack: null,
        component_stack: null,
        cause: null,
        details: { dropped: count },
        page_build: pageBuild,
        count: 1,
      });
    }
  }

  async function post(body: FailureReportRequest): Promise<void> {
    try {
      await connection()?.(body);
    } catch {
      // Dropped; see `createServerSink`.
    }
  }

  function hold(body: FailureReportRequest): void {
    const key = identity(body);
    const same = held.get(key);
    if (same !== undefined) {
      same.count += body.count;
    } else if (held.size >= MAX_HELD) {
      droppedWhileHeld += body.count;
    } else {
      held.set(key, body);
    }
  }

  function sendHeld(): void {
    if (connection() === null) {
      return;
    }
    const bodies = [...held.values()];
    held.clear();
    const dropped = droppedWhileHeld;
    droppedWhileHeld = 0;
    bodies.forEach(admit);
    admitDropped(dropped);
  }

  return {
    report: (report) => {
      hold(failureReportBody(report, pageBuild));
      sendHeld();
    },
    sendHeld,
  };
}

/**
 * What makes two reports the same failure. The details may differ (a count, a
 * path); those of the first are the ones sent.
 */
function identity({ level, operation, message, stack }: FailureReportRequest): string {
  return JSON.stringify([level, operation, message, stack]);
}
