import type { BoardEntry } from '@delta/wire-gen';
import { Button, Dialog } from '@delta/ui-kit';

/**
 * Asks before a board's file is deleted: names the board by its title and
 * path, says the file goes, and that the undo keys cannot bring it back (a
 * delete is not an edit the pane's history holds).
 * Open while `entry` is given; Cancel, Escape and a click outside call
 * `onCancel`, and Delete calls `onConfirm`.
 */
export function DeleteBoardDialog({
  entry,
  onCancel,
  onConfirm,
}: {
  entry: BoardEntry | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={entry !== null}
      onClose={onCancel}
      title="Delete this board?"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} data-testid="board-delete-cancel">
            Cancel
          </Button>
          <Button variant="primary" onClick={onConfirm} data-testid="board-delete-confirm">
            Delete
          </Button>
        </>
      }
    >
      {entry !== null && (
        <div data-testid="board-delete-dialog" className="flex flex-col gap-2 text-secondary text-fg">
          {entry.state === 'readable' && <p className="font-medium break-words">{entry.title}</p>}
          <p className="font-mono text-caption break-all text-fg-muted">{entry.path}</p>
          <p>
            The file is deleted from the working directory. Ctrl+Z cannot bring it
            back.
          </p>
          <p className="text-caption text-fg-muted">
            Its comment threads are kept, and come back if the file is restored.
          </p>
        </div>
      )}
    </Dialog>
  );
}
