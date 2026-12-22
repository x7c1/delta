import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Button } from '@delta/ui-kit';
import { copyOutcome, useCopy } from '../../hooks/useCopy';
import { CheckIcon, CrossIcon } from '../board/BoardIcons';
import { FLOATING_MENU_CLASS, FLOATING_MENU_ITEM_CLASS } from './floatingCard';
import { CopyIcon } from './TextActionIcons';
import { moveToWholePixels, wholeWidth } from './wholePixels';

/**
 * How long the pointer rests on a piece of code before its copy button shows,
 * ms: passing over a sentence full of short code does not flicker.
 */
export const SHOW_DELAY_MS = 200;
/** How long the button outlasts the pointer, ms: enough to reach it. */
export const HIDE_DELAY_MS = 200;

/** The button's height with its frame, px (see `FLOATING_MENU_ITEM_CLASS`). */
const BUTTON_HEIGHT = 38;
/** How far the button reaches into the code it copies, px, so no gap parts them. */
const OVERLAP = 6;
/** The button's distance from a code block's corner, px. */
const BLOCK_INSET = 2;

/** The code the button copies, and the button's place within the area, px. */
interface Target {
  code: Element;
  top: number;
  /** Where its left edge goes, room allowing; `null` for as far right as it can. */
  left: number | null;
  /** What its right edge may not pass. */
  maxRight: number;
}

/** The code block, or else the inline code, that `node` lies in. */
function codeAt(node: EventTarget): Element | null {
  return node instanceof Element ? (node.closest('pre') ?? node.closest('code')) : null;
}

/**
 * Where the button goes for `code`: inside a block's top right corner, and
 * over the top right corner of inline code — of the line the pointer is on,
 * when it is broken across lines.
 */
function place(code: Element, area: Element, pointerY: number): Target {
  const bounds = area.getBoundingClientRect();
  if (code.tagName === 'PRE') {
    const box = code.getBoundingClientRect();
    return {
      code,
      left: null,
      maxRight: box.right - bounds.left - BLOCK_INSET,
      // Centred on a block of one line, which is no taller than the button.
      top: box.top - bounds.top + Math.min(BLOCK_INSET, (box.height - BUTTON_HEIGHT) / 2),
    };
  }
  const lines = [...code.getClientRects()];
  const line =
    lines.find(({ top, bottom }) => top <= pointerY && pointerY <= bottom) ??
    lines.at(-1) ??
    code.getBoundingClientRect();
  return {
    code,
    left: line.right - bounds.left - OVERLAP,
    maxRight: bounds.width,
    top: line.top - bounds.top - BUTTON_HEIGHT + OVERLAP,
  };
}

/**
 * Rendered Markdown whose code can be copied: resting the pointer on inline
 * code or a code block shows a small button over its corner. The button floats
 * over the text, so it never moves it, and there is one for the whole area
 * rather than one in each `<code>`, so the Markdown's own elements — and what
 * is selected, quoted or copied by hand from them — stay as they are.
 *
 * A click on the code itself does not copy: selecting text in it would
 * overwrite the clipboard. The button also stays away while a mouse button is
 * held, so it does not get in the way of a selection.
 */
export function CodeCopyArea({ children }: { children: ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [target, setTarget] = useState<Target | null>(null);

  /** Do `action` after `delay`, in place of what was waiting. */
  const later = useCallback((action: () => void, delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(action, delay);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const hide = () => setTarget(null);
  const onMouseOver = (event: MouseEvent) => {
    if (event.buttons !== 0) {
      return;
    }
    const code = codeAt(event.target);
    if (code === null) {
      later(hide, HIDE_DELAY_MS);
    } else if (code === target?.code) {
      window.clearTimeout(timer.current);
    } else {
      const { clientY } = event;
      later(() => {
        if (area.current !== null && code.isConnected) {
          setTarget(place(code, area.current, clientY));
        }
      }, SHOW_DELAY_MS);
    }
  };

  return (
    <div
      ref={area}
      className="relative min-w-0"
      onMouseOver={onMouseOver}
      onMouseLeave={() => later(hide, HIDE_DELAY_MS)}
      onMouseDown={() => {
        window.clearTimeout(timer.current);
        hide();
      }}
    >
      {children}
      {target !== null && (
        <CodeCopyButton
          target={target}
          onReach={() => window.clearTimeout(timer.current)}
        />
      )}
    </div>
  );
}

function CodeCopyButton({ target, onReach }: { target: Target; onReach: () => void }) {
  const { state, copy } = useCopy();
  const label = copyOutcome(state) ?? 'Copy code';
  const frame = useRef<HTMLDivElement>(null);
  // Measured, since the button is as wide as what it says: "Copied" is wider
  // than "Copy", and at the right edge it grows to the left.
  useLayoutEffect(() => {
    const area = frame.current?.offsetParent;
    if (frame.current !== null && area != null) {
      const furthest = target.maxRight - wholeWidth(frame.current);
      moveToWholePixels(frame.current, area.getBoundingClientRect(), {
        top: target.top,
        left: Math.min(target.left ?? furthest, furthest),
      });
    }
  }, [target, state]);
  return (
    <div
      ref={frame}
      className={`${FLOATING_MENU_CLASS} absolute z-10`}
      // Kept from the area: over the button is neither off the code nor on
      // another one, and a press here is not the start of a selection — nor
      // does it drop the one there is.
      onMouseOver={(event) => {
        event.stopPropagation();
        onReach();
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
        event.preventDefault();
      }}
    >
      <Button
        size="sm"
        variant="ghost"
        aria-label={label}
        title={label}
        data-testid="copy-code"
        className={FLOATING_MENU_ITEM_CLASS}
        // A block's text ends in a line break that is the fence's, not the code's.
        onClick={() => copy((target.code.textContent ?? '').replace(/\n$/, ''))}
      >
        {state === 'copied' ? (
          <CheckIcon className="size-4 text-success" />
        ) : state === 'failed' ? (
          <CrossIcon className="size-4 text-danger" />
        ) : (
          <CopyIcon className="size-4 text-fg-muted" />
        )}
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Failed' : 'Copy'}
      </Button>
    </div>
  );
}
