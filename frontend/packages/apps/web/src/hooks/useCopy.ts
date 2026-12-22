import { useCallback, useEffect, useState } from 'react';

/** How long a copy control says "Copied" (or "Copy failed") after a click. */
const COPY_FEEDBACK_MS = 1500;

export type CopyState = 'idle' | 'copied' | 'failed';

/** What a copy control says of its last copy; `null` while it has none to tell. */
export function copyOutcome(state: CopyState): string | null {
  return state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : null;
}

/** Copies text to the clipboard, and says for a moment how that went. */
export function useCopy(): { state: CopyState; copy: (text: string) => void } {
  const [state, setState] = useState<CopyState>('idle');

  useEffect(() => {
    if (state === 'idle') {
      return;
    }
    const timer = window.setTimeout(() => setState('idle'), COPY_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [state]);

  // Started inside a promise so a webview without `navigator.clipboard`, where
  // the call throws synchronously, also ends in "Copy failed" rather than no change.
  const copy = useCallback((text: string) => {
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setState('copied'),
        () => setState('failed'),
      );
  }, []);

  return { state, copy };
}
