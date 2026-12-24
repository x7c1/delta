import { Button, cn } from '@delta/ui-kit';
import { useNavStore } from '../../store/navStore';

/**
 * Opens the settings dialog: icon-only, so its accessible name is an
 * `aria-label`. The list's footer and the rail each have one.
 *
 * `framed` draws it as the twin of `NavigatorToggle`, which stands at the other
 * end of the rail: the same frame, size and color.
 */
export function SettingsButton({
  className,
  framed = false,
  testId,
}: {
  className?: string;
  framed?: boolean;
  testId: string;
}) {
  const settingsOpen = useNavStore((state) => state.settingsOpen);
  const openSettings = useNavStore((state) => state.openSettings);
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        framed
          ? 'border border-border-strong p-0 text-fg hover:bg-surface-elevated-hover'
          : 'px-1.5',
        className,
        settingsOpen && 'bg-surface-elevated-hover text-fg',
      )}
      data-testid={testId}
      aria-label="Settings"
      aria-pressed={settingsOpen}
      onClick={openSettings}
    >
      {framed ? (
        // The toggle's inside, so that the border adds to both alike.
        <span className="flex h-7 w-[30px] items-center justify-center">
          <SettingsIcon className="h-4 w-4" />
        </span>
      ) : (
        <SettingsIcon className="h-4 w-4" />
      )}
    </Button>
  );
}

/**
 * Gear glyph marking a "Settings" entry so it reads as a button.
 * Decorative — always `aria-hidden`, so the button's accessible name stays its
 * "Settings" label.
 */
function SettingsIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
