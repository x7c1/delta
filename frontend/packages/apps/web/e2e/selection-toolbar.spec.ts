import { test, expect } from '@playwright/test';
import { useManualEventControl } from './support/app';

/**
 * The selection toolbar follows the selection itself, not the mouse: a
 * selection extended with the keyboard (Shift+arrows, handled natively by the
 * browser) keeps the toolbar up, and Quote then takes the whole extended text
 * into the composer as a Markdown quote — without arming a branch.
 */
test('a keyboard-extended selection is quoted into the composer', async ({
  page,
}) => {
  await useManualEventControl(page);
  await page.goto('/');

  // Bring the conversation to the bottom so the message sits clear of the
  // pinned top region.
  await page.locator('[data-testid="message-item"]').last().scrollIntoViewIfNeeded();
  const message = page
    .locator('[data-testid="message-item"]')
    .filter({ hasText: 'List the files here.' });

  // Select the first word programmatically: no mouse event at all.
  await message.evaluate((article) => {
    const body = article.querySelector('[data-message-body]') ?? article;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const text = walker.nextNode()!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 'List'.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const toolbar = page.getByTestId('selection-toolbar');
  await expect(toolbar).toBeVisible();

  // Extend it with the keyboard; the browser moves the selection's focus.
  for (const word of [' the', ' files']) {
    for (let i = 0; i < word.length; i += 1) {
      await page.keyboard.press('Shift+ArrowRight');
    }
  }
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe('List the files');
  await expect(toolbar).toBeVisible();

  await toolbar.getByRole('button', { name: 'Quote' }).click();

  await expect(toolbar).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveValue('> List the files\n');
  await expect(page.getByRole('textbox')).toBeFocused();
  await expect(page.getByText('Branch from selected text')).toHaveCount(0);
});
