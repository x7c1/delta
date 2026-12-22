import { expect, test, type Locator } from '@playwright/test';
import { useManualEventControl } from './support/app';

/**
 * The menus that float over a reply's text lie on whole pixels: WebKit, which
 * the desktop app draws with, cuts off part of the right border of one that
 * does not. Their text and what they are placed by give them fractions.
 */

/** Which of the box's edges lie between two pixels. */
async function edgesBetweenPixels(menu: Locator): Promise<string[]> {
  return menu.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return Object.entries({ left, right, top, bottom })
      .filter(([, at]) => Math.abs(at - Math.round(at)) > 0.01)
      .map(([edge, at]) => `${edge}: ${at}`);
  });
}

test('the menus over a reply lie on whole pixels', async ({ page }) => {
  await useManualEventControl(page);
  await page.goto('/');
  const code = page.locator('[data-message-body] code').first();
  await code.hover();
  const copy = page.getByTestId('copy-code');
  await expect(copy).toBeVisible();
  expect(await edgesBetweenPixels(copy.locator('..'))).toEqual([]);

  // A paragraph away from the code, whose button would be in the way.
  await page.locator('[data-message-body] p', { hasNotText: 'math' }).last().click({ clickCount: 3 });
  const toolbar = page.getByTestId('selection-toolbar');
  await expect(toolbar).toBeVisible();
  expect(await edgesBetweenPixels(toolbar)).toEqual([]);
});
