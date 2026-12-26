import { useMemo, useState } from 'react';
import type { SessionId } from '@delta/model';
import { RegionFrame } from '../../reporting/RegionFrame';
import { RegionNotice } from '../../reporting/RegionNotice';
import { reloadableLazy } from '../../reporting/reloadableLazy';
import { useNavStore } from '../../store/navStore';

/**
 * The board pane, with React Flow, ELK and the layout behind it: loaded the
 * first time a board is opened, so none of it weighs on the main bundle.
 */
const lazyBoardPane = reloadableLazy(() =>
  import('./BoardPane').then(({ BoardPane }) => BoardPane),
);

/**
 * The board of `sessionId` in its region of the screen. Trying again after a
 * crash loads the pane's code again when that is what failed; the notice then
 * offers to reload the page too, for when loading again does not help.
 */
export function BoardRegion({ sessionId }: { sessionId: SessionId }) {
  const setBoardOpen = useNavStore((state) => state.setBoardOpen);
  const [attempt, setAttempt] = useState(0);
  const BoardPane = useMemo(
    () => lazyBoardPane.current(),
    // Each time the region is rendered anew.
    [attempt, sessionId],
  );
  return (
    <RegionFrame
      name="region.board"
      resetKey={sessionId}
      loading={
        <div
          data-testid="board-pane-loading"
          className="flex h-full items-center justify-center border-l border-border-default bg-surface text-secondary text-fg-subtle"
        >
          Loading the board…
        </div>
      }
      crashed={(crash) => (
        <RegionNotice
          part="The board"
          className="border-l border-border-default"
          crash={{
            ...crash,
            retry: () => {
              setAttempt((count) => count + 1);
              crash.retry();
            },
          }}
          {...(lazyBoardPane.loadFailed() && {
            // Drafts are kept in memory only (`composerStore`).
            note: 'If trying again does not help, reload the page. That discards any message you have not sent.',
            onReload: () => window.location.reload(),
          })}
          onClose={() => setBoardOpen(false)}
        />
      )}
    >
      <BoardPane sessionId={sessionId} />
    </RegionFrame>
  );
}
