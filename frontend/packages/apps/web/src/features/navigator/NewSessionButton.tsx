import { Button, PlusIcon } from '@delta/ui-kit';
import { useComposerStore } from '../../store/composerStore';
import { useNavStore } from '../../store/navStore';

/**
 * The navigator's primary action, styled as an outlined button (transparent
 * with a thin border, a faint fill on hover) so it reads clearly as a button
 * while staying lighter than a solid fill.
 *
 * It always (re)starts the new-session flow, even when already in that state:
 * changing focus is not enough, since the new-session screen leads with the
 * inline picker (PR / Repository / Directory). Any prior selection is reset for
 * a clean start: clearing the workdir also drops its provenance (any PR pick),
 * and the launch options reseed.
 */
export function NewSessionButton() {
  const startNewSession = useNavStore((state) => state.startNewSession);
  const setNewSessionWorkdir = useComposerStore((state) => state.setNewSessionWorkdir);
  const resetNewSessionLaunchOptions = useComposerStore(
    (state) => state.resetNewSessionLaunchOptions,
  );
  return (
    <Button
      variant="ghost"
      size="sm"
      className="min-w-0 flex-1 justify-start border border-border-strong text-fg"
      onClick={() => {
        startNewSession();
        setNewSessionWorkdir(null);
        resetNewSessionLaunchOptions();
      }}
    >
      <PlusIcon size={14} />
      New session
    </Button>
  );
}
