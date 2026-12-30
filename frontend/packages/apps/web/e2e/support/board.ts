import { expect, test, type Page } from '@playwright/test';

/**
 * How long the board pane may take to draw its board after it opens or the
 * page loads: on a loaded machine, longer than the default 5-second assertion
 * wait (docs/guides/development/e2e.md says why). Only this wait gets it; once
 * the board is drawn, the default holds.
 */
const BOARD_DRAWN_TIMEOUT_MS = 30_000;

/**
 * Wait until the board pane has drawn its board: `BoardView` is `aria-busy`
 * until React Flow reports it ready, and it is rendered only once the board
 * is laid out. The test's own time limit is as long as this one wait may take,
 * so the wait adds its allowance to it.
 */
export async function waitForBoard(page: Page): Promise<void> {
  const { timeout } = test.info();
  // 0 is no limit, as when debugging.
  if (timeout > 0) {
    test.setTimeout(timeout + BOARD_DRAWN_TIMEOUT_MS);
  }
  await expect(page.getByTestId('board-view')).toHaveAttribute('aria-busy', 'false', {
    timeout: BOARD_DRAWN_TIMEOUT_MS,
  });
}

/** Open the board pane from the header and wait until it has drawn its board. */
export async function openBoard(page: Page): Promise<void> {
  await page.getByTestId('board-toggle').click();
  await waitForBoard(page);
}
