import { Button, cn } from '@delta/ui-kit';
import type { RegionCrash } from './RegionFrame';

export interface RegionNoticeProps {
  /** The part that crashed, as the sentence's subject: `The board`. */
  part: string;
  /** What else the user should know, such as what was cancelled. */
  note?: string;
  /**
   * What `RegionFrame` gives `crashed`; it adds the button to try again. Leave
   * it out when there is nothing left to try.
   */
  crash?: RegionCrash;
  /** Reloads the page. Pass it when rendering the region anew may not help. */
  onReload?: () => void;
  /** Closes the region. Leave it out for a region that is always shown. */
  onClose?: () => void;
  className?: string;
}

/** What takes the place of a crashed region (see `RegionFrame`). */
export function RegionNotice({
  part,
  note,
  crash,
  onReload,
  onClose,
  className,
}: RegionNoticeProps) {
  return (
    <div
      role="alert"
      data-testid="region-notice"
      className={cn(
        'flex h-full flex-col items-center justify-center gap-2 bg-surface p-4 text-center text-secondary text-fg-muted',
        className,
      )}
    >
      <p>{part} could not be displayed.</p>
      {crash !== undefined && crash.failedRetries > 0 && (
        <p>
          It failed again
          {crash.failedRetries > 1 && ` (${crash.failedRetries} times)`}.
        </p>
      )}
      <p className="text-caption text-fg-subtle">
        The rest of the app still works.{note !== undefined && ` ${note}`}
      </p>
      <div className="flex gap-2">
        {crash !== undefined && (
          <Button size="sm" variant="secondary" onClick={crash.retry}>
            Try again
          </Button>
        )}
        {onReload !== undefined && (
          <Button size="sm" variant="secondary" onClick={onReload}>
            Reload
          </Button>
        )}
        {onClose !== undefined && (
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        )}
      </div>
    </div>
  );
}
