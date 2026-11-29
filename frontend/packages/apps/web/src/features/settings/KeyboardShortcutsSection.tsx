import { useSettingsStore } from '../../store/settingsStore';

/**
 * Keyboard shortcuts category content: the on/off switch for the transcript
 * selection shortcuts — `Q` quotes the selected text into the composer, `B`
 * threads from it — which act only while the selection toolbar is shown.
 *
 * Off by default; `DEFAULT_SELECTION_SHORTCUTS` in the settings store says why.
 */
export function KeyboardShortcutsSection() {
  const selectionShortcuts = useSettingsStore(
    (state) => state.selectionShortcuts,
  );
  const setSelectionShortcuts = useSettingsStore(
    (state) => state.setSelectionShortcuts,
  );

  return (
    <section className="w-full" data-testid="keyboard-shortcuts-section">
      <h3 className="mb-1 text-secondary font-semibold text-fg">
        Keyboard shortcuts
      </h3>
      <p className="mb-4 text-caption text-fg-muted">
        Selecting text in the conversation shows a toolbar with{' '}
        <span className="font-medium">Quote</span> and{' '}
        <span className="font-medium">Thread</span>. These shortcuts act on the
        selection while that toolbar is shown, never while typing in a text
        field.
      </p>
      <div className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface-elevated p-3">
        <label
          className="flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2 text-secondary text-fg"
          data-testid="selection-shortcuts-option"
        >
          <input
            type="checkbox"
            checked={selectionShortcuts}
            onChange={(event) => setSelectionShortcuts(event.target.checked)}
            className="h-3.5 w-3.5 accent-accent"
          />
          <span className="flex flex-1 flex-col">
            <span className="font-medium">Selection shortcuts</span>
            <span className="text-caption text-fg-muted">
              <kbd>Q</kbd> quotes the selected text into the message,{' '}
              <kbd>B</kbd> starts a thread from it. Off by default, since
              single-letter keys can override browser or app shortcuts.
            </span>
          </span>
        </label>
      </div>
    </section>
  );
}
