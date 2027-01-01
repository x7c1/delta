import { act } from '@testing-library/react';

/** The line height the simulated layout gives a quote's text, in pixels. */
const QUOTE_LINE_HEIGHT = 20;
/** The width of one character in the simulated layout, in pixels. */
const QUOTE_CHAR_WIDTH = 8;
/** The width quotes are laid out at until `setWidth` changes it. */
const DEFAULT_QUOTE_WIDTH = 400;

export interface QuoteLayout {
  /**
   * Lay the quotes out at `width` pixels and notify their `ResizeObserver`s,
   * as a browser does when the pane is resized.
   */
  setWidth: (width: number) => void;
  restore: () => void;
}

/**
 * jsdom lays nothing out, so a quote's height is simulated here: the elements
 * with one of `testIds` get a line height from a style sheet, which
 * `getComputedStyle` reads, and a `scrollHeight` of their text wrapped at the
 * current width — each line break starts a line, and a line longer than the
 * width wraps onto as many lines as it fills. `ResizeObserver` is replaced by
 * one that `setWidth` fires. Call `restore` after the test.
 */
export function installQuoteLayout(testIds: readonly string[]): QuoteLayout {
  let width = DEFAULT_QUOTE_WIDTH;
  const selectors = testIds.map((id) => `[data-testid="${id}"]`);

  const style = document.createElement('style');
  style.textContent = `${selectors.join(', ')} { line-height: ${QUOTE_LINE_HEIGHT}px; }`;
  document.head.appendChild(style);

  // jsdom defines `scrollHeight` on `Element.prototype`; the stub shadows it
  // on `HTMLElement.prototype`, where `restore` puts back whatever was there.
  const ownScrollHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollHeight',
  );
  const inherited = Object.getOwnPropertyDescriptor(
    Element.prototype,
    'scrollHeight',
  );
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (!selectors.some((selector) => this.matches(selector))) {
        return (ownScrollHeight ?? inherited)?.get?.call(this) ?? 0;
      }
      const charsPerLine = Math.max(1, Math.floor(width / QUOTE_CHAR_WIDTH));
      const lines = (this.textContent ?? '')
        .split('\n')
        .reduce(
          (sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)),
          0,
        );
      return lines * QUOTE_LINE_HEIGHT;
    },
  });

  const observers = new Set<{
    callback: ResizeObserverCallback;
    observer: ResizeObserver;
    observed: Set<Element>;
  }>();
  const original = globalThis.ResizeObserver;
  class SimulatedResizeObserver implements ResizeObserver {
    private readonly entry: {
      callback: ResizeObserverCallback;
      observer: ResizeObserver;
      observed: Set<Element>;
    };
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, observer: this, observed: new Set() };
      observers.add(this.entry);
    }
    observe(el: Element): void {
      this.entry.observed.add(el);
    }
    unobserve(el: Element): void {
      this.entry.observed.delete(el);
    }
    disconnect(): void {
      this.entry.observed.clear();
      observers.delete(this.entry);
    }
  }
  globalThis.ResizeObserver =
    SimulatedResizeObserver as unknown as typeof ResizeObserver;

  return {
    setWidth: (next) => {
      width = next;
      act(() => {
        for (const { callback, observer, observed } of [...observers]) {
          if (observed.size > 0) {
            callback([], observer);
          }
        }
      });
    },
    restore: () => {
      globalThis.ResizeObserver = original;
      if (ownScrollHeight === undefined) {
        delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
      } else {
        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', ownScrollHeight);
      }
      style.remove();
    },
  };
}
