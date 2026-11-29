/**
 * Whether a keydown targeting this element is text entry a transcript
 * keyboard handler (the timeline's arrow stepping, the selection toolbar's
 * shortcuts) must never hijack: form controls (`input`,
 * `textarea`, `select`) and anything inside a contentEditable region.
 * `isContentEditable` is inherited — an element inside an editable
 * ancestor reports `true` — so the single property read covers "anything
 * inside" without walking ancestors. Non-element targets (`window`,
 * `document`) are trivially not editable.
 *
 * The `textarea` case covers both the composer AND xterm's hidden helper
 * textarea (`.xterm-helper-textarea` in TerminalPane), which is how all
 * keyboard input reaches the terminal — so keys typed into the
 * terminal are never swallowed by those handlers.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target instanceof HTMLElement && target.isContentEditable;
}
