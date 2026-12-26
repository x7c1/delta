import { Suspense, useRef, useState, type ReactNode } from 'react';
import { ErrorBoundary } from '@delta/ui-kit';
import type { FailureDetails, RegionName } from './failureReport';
import { reportError } from './report';

/**
 * How soon after trying again a crash counts as the same failure, in ms: long
 * enough for an effect, or a load that fails at once, to crash the region.
 */
const FAILED_AGAIN_WITHIN = 5_000;

/** What the notice of a crashed region is given. */
export interface RegionCrash {
  /** Renders the region anew. */
  retry: () => void;
  /** How many times in a row trying again has crashed at once. */
  failedRetries: number;
}

export interface RegionFrameProps {
  /** The operation name the region's crash is reported under. */
  name: RegionName;
  /**
   * Short facts to report with a crash. Pass what was chosen to show, such as
   * a board's path: the component stack does not say which one it was.
   */
  details?: FailureDetails;
  /** Shown while something in the region is still loading. */
  loading: ReactNode;
  /**
   * Shown in place of the region once it has crashed. A `RegionNotice`, or
   * nothing.
   */
  crashed: (crash: RegionCrash) => ReactNode;
  /**
   * Called once the crash is reported. Use it to settle what the region left
   * waiting, such as a question it can no longer ask, or to forget what it
   * remembers that would crash it again.
   */
  onCrash?: () => void;
  /**
   * A crashed region is rendered again when this changes. Pass what the region
   * shows (e.g. the focused session's id).
   */
  resetKey?: unknown;
  children: ReactNode;
}

/**
 * The frame around a region of the screen. A crash inside is reported, and
 * `crashed` takes the place of that region alone; `loading` does while the
 * region's lazy code loads.
 */
export function RegionFrame({
  name,
  details,
  loading,
  crashed,
  onCrash,
  resetKey,
  children,
}: RegionFrameProps) {
  // When the user last tried again, and the reset key then: a crash after the
  // key changed is of something else, not the same failure again.
  const tried = useRef<{ at: number; resetKey: unknown } | null>(null);
  const [failedRetries, setFailedRetries] = useState(0);
  return (
    <ErrorBoundary
      resetKey={resetKey}
      fallback={(_error, renderAnew) =>
        crashed({
          failedRetries,
          retry: () => {
            tried.current = { at: performance.now(), resetKey };
            renderAnew();
          },
        })
      }
      onError={(error, { componentStack }) => {
        reportError(name, {
          caught: error,
          details: { ...details, componentStack: componentStack ?? null },
        });
        const last = tried.current;
        const failedAgain =
          last !== null &&
          last.resetKey === resetKey &&
          performance.now() - last.at < FAILED_AGAIN_WITHIN;
        tried.current = null;
        setFailedRetries((count) => (failedAgain ? count + 1 : 0));
        onCrash?.();
      }}
    >
      <Suspense fallback={loading}>{children}</Suspense>
    </ErrorBoundary>
  );
}
