import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Button } from '@delta/ui-kit';
import { copyOutcome, useCopy } from '../../hooks/useCopy';
import { CheckIcon, CrossIcon } from '../board/BoardIcons';
import { isPathLike } from '../open-path/pathLike';
import { useOpenPath } from '../open-path/useOpenPath';
import { FLOATING_MENU_CLASS, FLOATING_MENU_ITEM_CLASS } from './floatingCard';
import { CopyIcon, OpenIcon } from './TextActionIcons';
import { moveToWholePixels, wholeWidth } from './wholePixels';

/**
 * How long the pointer rests on a piece of code before its copy button shows,
 * ms: passing over a sentence full of short code does not flicker.
 */
export const SHOW_DELAY_MS = 200;
/** How long the button outlasts the pointer, ms: enough to reach it. */
export const HIDE_DELAY_MS = 200;

/** The height of the menu with one button, px (see `FLOATING_MENU_ITEM_CLASS`). */
const BUTTON_HEIGHT = 38;
/** How far the button reaches into the code it copies, px, so no gap parts them. */
const OVERLAP = 6;
/** The button's distance from a code block's corner, px. */
const BLOCK_INSET = 2;

/** The code the button copies, and the button's place within the area, px. */
interface Target {
  code: Element;
  /** Where its top goes, given its height. */
  top: (height: number) => number;
  /** Where its left edge goes, room allowing; `null` for as far right as it can. */
  left: number | null;
  /** What its right edge may not pass. */
  maxRight: number;
}

/** The code block, or else the inline code, that `node` lies in. */
function codeAt(node: EventTarget): Element | null {
  return node instanceof Element ? (node.closest('pre') ?? node.closest('code')) : null;
}

/** The top of the part of `element` in view: that of what it scrolls in. */
function visibleTop(element: Element): number {
  for (let around = element.parentElement; around !== null; around = around.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(around).overflowY)) {
      return around.getBoundingClientRect().top;
    }
  }
  return 0;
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
      top: () =>
        box.top - bounds.top + Math.min(BLOCK_INSET, (box.height - BUTTON_HEIGHT) / 2),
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
    // Above the line, or below it where the pane has no room above.
    top: (height) => {
      const above = line.top - height + OVERLAP;
      const fits = above >= visibleTop(area);
      return (fits ? above : line.bottom - OVERLAP) - bounds.top;
    },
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
 *
 * Above it, inline code that names a file or directory gets a second button,
 * which opens it with the default application (see `useOpenPath`). `cwd` is the
 * directory the text was written in, which its relative paths are taken from.
 */
export function CodeCopyArea({
  cwd,
  children,
}: {
  cwd: string | null;
  children: ReactNode;
}) {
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
          cwd={cwd}
          onReach={() => window.clearTimeout(timer.current)}
        />
      )}
    </div>
  );
}

function CodeCopyButton({
  target,
  cwd,
  onReach,
}: {
  target: Target;
  cwd: string | null;
  onReach: () => void;
}) {
  const { state, copy } = useCopy();
  const label = copyOutcome(state) ?? 'Copy code';
  const path = useMemo(() => {
    const text = target.code.textContent ?? '';
    return target.code.tagName !== 'PRE' && isPathLike(text)
      ? { path: text, base: cwd }
      : null;
  }, [target, cwd]);
  const open = useOpenPath(path);
  const openable = open !== null;
  const frame = useRef<HTMLDivElement>(null);
  // Measured, since the button is as wide as what it says: "Copied" is wider
  // than "Copy", and "Open" comes once the path is found to exist. At the right
  // edge it grows to the left, and over inline code upwards.
  useLayoutEffect(() => {
    const area = frame.current?.offsetParent;
    if (frame.current !== null && area != null) {
      const furthest = target.maxRight - wholeWidth(frame.current);
      moveToWholePixels(frame.current, area.getBoundingClientRect(), {
        top: target.top(frame.current.offsetHeight),
        left: Math.min(target.left ?? furthest, furthest),
      });
    }
  }, [target, state, openable]);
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
      {open !== null && (
        <Button
          size="sm"
          variant="ghost"
          title="Open with the default application"
          data-testid="open-path"
          className={FLOATING_MENU_ITEM_CLASS}
          onClick={open}
        >
          <OpenIcon className="size-4 text-fg-muted" />
          Open
        </Button>
      )}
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
