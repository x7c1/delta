import { chromium, test, expect } from '@playwright/test';
import { useManualEventControl } from './support/app';

/**
 * The toggle undoes itself without the pointer moving, so it has to be at the
 * same place open and collapsed; and it is framed like the New session button,
 * so the two have to be as high.
 *
 * At 1.25 as well: there a 1px border is drawn thinner, and a toggle with a
 * height of its own came out a pixel higher than the button beside it. Only a
 * browser started at that scale does so; Playwright's `deviceScaleFactor`
 * leaves the border as it is.
 */
for (const scale of [1, 1.25]) {
  test(`the session list collapses and opens under a still pointer at ${scale}x`, async ({
    baseURL,
  }) => {
    const browser = await chromium.launch({
      args: [`--force-device-scale-factor=${scale}`, '--window-size=1400,800'],
    });
    try {
      const context = await browser.newContext({
        baseURL,
        viewport: null,
        deviceScaleFactor: undefined,
      });
      const page = await context.newPage();
      await useManualEventControl(page);
      await page.goto('/');
      expect(await page.evaluate(() => window.devicePixelRatio)).toBe(scale);
      const collapse = page.getByRole('button', { name: 'Collapse the session list' });
      const keepOpen = page.getByRole('button', { name: 'Keep the session list open' });
      const list = page.getByTestId('navigator-list');

      const open = (await collapse.boundingBox())!;
      const newSession = (await page
        .getByRole('button', { name: 'New session' })
        .boundingBox())!;
      expect(open.y).toBeCloseTo(newSession.y, 2);
      expect(open.height).toBeCloseTo(newSession.height, 2);

      await page.mouse.move(open.x + open.width / 2, open.y + open.height / 2);
      await page.mouse.down();
      await page.mouse.up();
      await expect(keepOpen).toBeVisible();
      await expect(list).toBeHidden();
      expect(await keepOpen.boundingBox()).toEqual(open);

      await page.mouse.down();
      await page.mouse.up();
      await expect(collapse).toBeVisible();
      await expect(list).toBeVisible();
    } finally {
      await browser.close();
    }
  });
}

test('the collapsed list floats out under the pointer and survives a reload', async ({
  page,
}) => {
  await useManualEventControl(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Collapse the session list' }).click();
  await page.reload();

  const rail = page.getByTestId('navigator-rail');
  const list = page.getByTestId('navigator-list');
  await expect(rail).toBeVisible();
  await expect(list).toBeHidden();

  await rail.getByRole('listitem').first().hover();
  await expect(list).toBeVisible();
  // The way to the list, and the list itself, keep it out.
  await list.getByRole('button', { name: 'New session' }).hover();
  await page.waitForTimeout(400);
  await expect(list).toBeVisible();

  await page.mouse.move(900, 400);
  await expect(list).toBeHidden();
});
