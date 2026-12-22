import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';

/**
 * An input in place of the text it edits, focused and selected when it
 * opens. Enter confirms a one-line input and Ctrl/Cmd+Enter a multi-line
 * one; leaving the field confirms too; Escape cancels. `onDone` is called
 * once, with the text, or `null` when cancelled.
 *
 * Its keys never reach the pane, so Delete or Escape typed here does not act
 * on the board; and the Enter that ends an IME composition is the IME's.
 * React Flow neither pans nor zooms from it (`nodrag nopan nowheel`).
 *
 * A multi-line one is as tall as its text, from one line up, so it grows as
 * lines are added rather than scrolling.
 */
export function InlineText({
  initial,
  multiline = false,
  placeholder,
  label,
  testId,
  className,
  style,
  onDone,
}: {
  initial: string;
  multiline?: boolean;
  placeholder: string;
  /** The input's accessible name. */
  label: string;
  /** The input's test id, when not the default for its kind. */
  testId?: string;
  className: string;
  style?: CSSProperties;
  onDone: (value: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = area.current;
    if (field === null) {
      return;
    }
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }, [value]);
  const finish = (confirmed: boolean) => {
    if (done.current) {
      return;
    }
    done.current = true;
    onDone(confirmed ? value : null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    } else if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      finish(true);
    }
  };
  const common = {
    className: `nodrag nopan nowheel ${className}`,
    style,
    value,
    placeholder,
    'aria-label': label,
    autoFocus: true,
    onFocus: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) =>
      event.currentTarget.select(),
    onBlur: () => finish(true),
    onKeyDown,
    // Neither a click nor a double-click in the field reaches the drawing.
    onClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
    onDoubleClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
  };
  return multiline ? (
    <textarea
      {...common}
      ref={area}
      data-testid={testId ?? 'board-note-input'}
      rows={1}
      onChange={(event) => setValue(event.target.value)}
    />
  ) : (
    <input
      {...common}
      data-testid={testId ?? 'board-label-input'}
      type="text"
      onChange={(event) => setValue(event.target.value)}
    />
  );
}
