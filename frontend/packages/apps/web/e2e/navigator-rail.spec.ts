import { chromium, test, expect } from '@playwright/test';
import { SESSION_ID } from '@delta/api-mocks';
import { emitEvent, useManualEventControl } from './support/app';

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

test('the foot of the rail shows usage and settings, and does not call the list out', async ({
  page,
}) => {
  await useManualEventControl(page);
  await page.goto('/');
  await expect(page.getByTestId('composer-card')).toBeVisible();
  await emitEvent(page, {
    kind: 'status_updated',
    session_id: SESSION_ID,
    snapshot: {
      provider: 'claude',
      model_id: null,
      model_display_name: null,
      context_used_percentage: null,
      context_window_size: null,
      context_current_usage: null,
      total_input_tokens: null,
      rate_limits: [
        {
          duration_seconds: 5 * 3600,
          used_percentage: 35,
          resets_at: Math.floor(Date.now() / 1000) + 2 * 3600,
        },
        { duration_seconds: 7 * 86400, used_percentage: 100, resets_at: null },
      ],
      total_cost_usd: null,
      current_dir: null,
    },
  });
  await page.getByRole('button', { name: 'Collapse the session list' }).click();
  await page.mouse.move(900, 400);

  const rail = page.getByTestId('navigator-rail');
  const list = page.getByTestId('navigator-list');
  const content = page.getByTestId('rail-footer-content');
  const fiveHours = page.getByTestId('rail-rate-limit-5h');
  await expect(list).toBeHidden();
  await expect(fiveHours).toBeVisible();
  // Everything fits the rail's width.
  expect(await content.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const track = (await fiveHours.getByRole('meter').boundingBox())!;
  const fill = (await fiveHours.getByRole('meter').locator('div').boundingBox())!;
  expect(fill.height / track.height).toBeCloseTo(0.35, 1);
  expect(fill.y + fill.height).toBeCloseTo(track.y + track.height, 0);

  // Two meters together line up with a session tile.
  const tile = (await rail.getByRole('listitem').first().boundingBox())!;
  const sevenDays = (await page.getByTestId('rail-rate-limit-7d').boundingBox())!;
  expect(sevenDays.x + sevenDays.width - track.x).toBeCloseTo(tile.width, 0);
  expect(Math.abs(track.x - tile.x)).toBeLessThanOrEqual(1);

  // The settings button is framed like the toggle at the head of the rail.
  const toggle = (await page
    .getByRole('button', { name: 'Keep the session list open' })
    .boundingBox())!;
  const settings = (await page.getByTestId('rail-settings-entry').boundingBox())!;
  expect(settings.x).toBeCloseTo(toggle.x, 1);
  expect(settings.width).toBeCloseTo(toggle.width, 1);
  expect(settings.height).toBeCloseTo(toggle.height, 1);

  // Resting on it leaves the list away.
  await fiveHours.hover();
  await page.waitForTimeout(500);
  await expect(list).toBeHidden();

  // The tiles call the list out, which takes the foot's place.
  const place = await content.boundingBox();
  await rail.getByRole('listitem').first().hover();
  await expect(list).toBeVisible();
  await expect(content).toBeHidden();
  expect(await content.boundingBox()).toEqual(place);

  // Back down the rail, the list goes and the foot returns.
  await page.mouse.move(place!.x + place!.width / 2, place!.y + 20);
  await expect(list).toBeHidden();
  await expect(content).toBeVisible();

  await page.getByTestId('rail-settings-entry').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
