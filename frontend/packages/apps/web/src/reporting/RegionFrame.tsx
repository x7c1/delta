import { Suspense, type ReactNode } from 'react';
import { ErrorBoundary } from '@delta/ui-kit';
import type { RegionName } from './failureReport';
import { reportError } from './report';

export interface RegionFrameProps {
  /** The operation name the region's crash is reported under. */
  name: RegionName;
  /** Shown while something in the region is still loading. */
  loading: ReactNode;
  /** Shown in place of the region once it has crashed. */
  crashed: ReactNode;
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
  loading,
  crashed,
  resetKey,
  children,
}: RegionFrameProps) {
  return (
    <ErrorBoundary
      resetKey={resetKey}
      fallback={() => crashed}
      onError={(error, { componentStack }) =>
        reportError(name, {
          caught: error,
          details: { componentStack: componentStack ?? null },
        })
      }
    >
      <Suspense fallback={loading}>{children}</Suspense>
    </ErrorBoundary>
  );
}
