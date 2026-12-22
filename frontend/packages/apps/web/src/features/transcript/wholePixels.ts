/**
 * Placing a floating menu on whole pixels. WebKit cuts off part of the right
 * and bottom border of one whose edges lie between two pixels, and its text
 * and what it is placed by give it such edges.
 */

/** Widen `menu` to a whole number of pixels, and return that width. */
export function wholeWidth(menu: HTMLElement): number {
  menu.style.width = '';
  const width = Math.ceil(menu.getBoundingClientRect().width);
  menu.style.width = `${width}px`;
  return width;
}

/**
 * Move `menu` to about `left` and `top` within the element it is positioned
 * in, whose box is `around`: to the nearest whole pixels of the viewport.
 */
export function moveToWholePixels(
  menu: HTMLElement,
  around: DOMRect,
  { left, top }: { left: number; top: number },
): void {
  menu.style.left = `${Math.round(around.left + left) - around.left}px`;
  menu.style.top = `${Math.round(around.top + top) - around.top}px`;
}
