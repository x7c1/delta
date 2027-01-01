import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * How long the board pane may take, after it opens or the page loads, to draw
 * its board or show the notice that the board could not be displayed: on a
 * loaded machine, longer than the default 5-second assertion wait
 * (docs/guides/development/e2e.md says why). Only these waits get it; once
 * the pane shows its content, the default holds.
 *
 * Both the mock-mode suite (`e2e/`) and the fake-mode suite (`e2e-fake/`)
 * wait on the pane through this module.
 */
const BOARD_PANE_TIMEOUT_MS = 30_000;

/**
 * The allowance for one wait on the board pane. The test's own time limit is
 * as long as that one wait may take, so this adds the allowance to it.
 */
function boardPaneTimeout(): number {
  const { timeout } = test.info();
  // 0 is no limit, as when debugging.
  if (timeout > 0) {
    test.setTimeout(timeout + BOARD_PANE_TIMEOUT_MS);
  }
  return BOARD_PANE_TIMEOUT_MS;
}

/**
 * Wait until the board pane has drawn its board: `BoardView` is `aria-busy`
 * until React Flow reports it ready and the first view (the fit, or the view
 * kept from an earlier visit) is in place, and it is rendered only once the
 * board is laid out.
 */
export async function waitForBoard(page: Page): Promise<void> {
  await expect(page.getByTestId('board-view')).toHaveAttribute('aria-busy', 'false', {
    timeout: boardPaneTimeout(),
  });
}

/**
 * Wait until the board pane shows `notice`, its region notice: it appears only
 * once the pane's code has failed to load, or has loaded and failed to draw the
 * board.
 * `text`, when given, is what the notice must contain.
 */
export async function waitForBoardNotice(notice: Locator, text?: string): Promise<void> {
  const timeout = boardPaneTimeout();
  if (text === undefined) {
    await expect(notice).toBeVisible({ timeout });
  } else {
    await expect(notice).toContainText(text, { timeout });
  }
}

/**
 * Wait until the board view is at rest: `BoardView` shows `data-view-moving`
 * from when the pane asks for a move of its view (a fit, a zoom step, a
 * reveal) until the move has ended and been drawn. Wait with it after what
 * starts such a move, before reading or measuring the view.
 */
export async function waitForStillView(page: Page): Promise<void> {
  await expect(page.getByTestId('board-view')).toHaveAttribute('data-view-moving', 'false');
}

/** Open the board pane from the header and wait until it has drawn its board. */
export async function openBoard(page: Page): Promise<void> {
  await page.getByTestId('board-toggle').click();
  await waitForBoard(page);
}
