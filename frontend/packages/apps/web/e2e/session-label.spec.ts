import { test, expect } from '@playwright/test';
import { useManualEventControl } from './support/app';

/**
 * With the session list collapsed, the top of the conversation says which
 * session it is, on one line clear of the buttons at its right.
 */
test('the conversation names its session while the list is collapsed', async ({
  page,
}) => {
  await useManualEventControl(page);
  await page.goto('/');
  const label = page.getByTestId('transcript-breadcrumb-overlay');
  await expect(page.getByText('What is a delta?')).toBeVisible();
  await expect(label).toHaveCount(0);

  await page.getByRole('button', { name: 'Collapse the session list' }).click();
  await expect(label).toContainText('delta');
  const oneLine = (await label.boundingBox())!.height;

  await page.mouse.move(900, 400);
  await page.getByRole('button', { name: /enter delta etymology/i }).click();
  await expect(label).toContainText('delta etymology');

  await page.setViewportSize({ width: 560, height: 800 });
  const box = (await label.boundingBox())!;
  expect(box.height).toBeCloseTo(oneLine, 0);
  const buttons = (await page.getByTestId('transcript-top-row').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(buttons.x);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Keep the session list open' }).click();
  await expect(label.getByRole('button', { name: 'main' })).toBeVisible();
});
