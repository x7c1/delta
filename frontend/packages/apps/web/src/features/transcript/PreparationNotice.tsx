import type { SessionId } from '@delta/model';
import { Badge, Spinner } from '@delta/ui-kit';
import { useLiveStore } from '../../store/liveStore';

/**
 * A focused session that waits for Delta to clone the repository it was
 * started from (`status: 'preparing'`).
 */
export interface PreparingSession {
  /**
   * The repository, `owner/repo`, as the session row names it; `null` only for
   * a row that does not, when the clone's own progress frames name it instead.
   */
  repository: string | null;
}

interface PreparationNoticeProps {
  sessionId: SessionId;
  preparing: PreparingSession;
}

/**
 * The starting notice of a session that waits for its repository's clone:
 * "Preparing owner/repo", then the phase git reports and how far through it
 * the latest `preparation_progress` frame said (no percentage before the first
 * frame, nor for a phase git counts rather than measures).
 *
 * It goes with the `preparing` status: once the launch starts, the session
 * reads `spawning` and its screen is a starting session's like any other. The
 * server announces that moment (`preparation_finished`): the clone's progress
 * is dropped from the store at once, so the notice no longer shows the clone's
 * last frame, and the refetch the event triggers brings the new status, which
 * takes the notice away.
 */
export function PreparationNotice({
  sessionId,
  preparing,
}: PreparationNoticeProps) {
  const progress = useLiveStore((state) => state.preparation[sessionId]);
  const repository =
    preparing.repository ?? progress?.repository ?? 'the repository';
  return (
    <div
      className="flex items-center gap-2 rounded-sm border border-info/30 bg-info/10 px-2 py-1 text-caption"
      data-testid="preparation-notice"
    >
      {/* "starting", not "cloning": the notice outlives the clone (see
          above), and it is the word the session's card shows too. */}
      <Spinner className="shrink-0" aria-label="starting the session" />
      <Badge className="shrink-0" tone="info">
        starting
      </Badge>
      <span className="min-w-0 flex-1 wrap-break-word text-fg-muted">
        Preparing {repository}
        {progress !== undefined && (
          <span data-testid="preparation-progress">
            {' — '}
            {progress.phase}
            {progress.percent !== undefined && ` ${progress.percent}%`}
          </span>
        )}
      </span>
    </div>
  );
}
