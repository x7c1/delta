import { expect, test, type Page } from '@playwright/test';
import { useManualEventControl } from './support/app';

/**
 * The copy button over a reply's code: that it is within reach of the code it
 * copies, moves no text, and fills the real clipboard. All need a real layout
 * and a real pointer.
 */

const PATH = '/tmp/scratchpad/with/a/path/long/enough/to/be/broken/across/two/lines/of/the/conversation/pane.png';
const REPLY = `Short: \`make dev\`. The image is at \`${PATH}\`, for now.\n\n\`\`\`sh\nmake dev\nmake open-url\n\`\`\``;

/** End the conversation with a reply holding code. */
async function addReply(page: Page): Promise<void> {
  await page.addInitScript((text) => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const response = await real(input, init);
      if (!/\/messages(\?|$)/.test(url) || !response.ok) {
        return response;
      }
      const body = (await response.json()) as { messages: Record<string, unknown>[] };
      const last = body.messages.at(-1)!;
      body.messages.push({
        ...last,
        uuid: 'code-1',
        role: 'assistant',
        seq: Number(last.seq) + 1,
        content: [{ type: 'text', text }],
      });
      return Response.json(body);
    };
  }, REPLY);
}

test('code in a reply is copied by the button over it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await useManualEventControl(page);
  await addReply(page);
  await page.goto('/');
  const button = page.getByTestId('copy-code');
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const path = page.locator('code', { hasText: PATH });
  await expect(path).toBeVisible();
  const before = await path.boundingBox();

  // From the code to the button in steps, as a hand moves.
  const copy = async () => {
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
    await button.click();
    await expect(button).toHaveAccessibleName('Copied');
  };

  await path.hover();
  await expect(button).toBeVisible();
  expect(await path.boundingBox()).toEqual(before);
  await copy();
  expect(await clipboard()).toBe(PATH);

  // The path can be opened too, by a button below it, still clear of the line.
  const open = page.getByTestId('open-path');
  const [copyBox, openBox] = [(await button.boundingBox())!, (await open.boundingBox())!];
  expect(openBox.x).toBeCloseTo(copyBox.x, 1);
  expect(openBox.y).toBeGreaterThanOrEqual(copyBox.y + copyBox.height);
  const lineTop = await path.evaluate((code) => code.getClientRects()[0]!.top);
  expect(openBox.y + openBox.height).toBeLessThanOrEqual(lineTop + 6);
  const request = page.waitForRequest(
    (sent) => sent.method() === 'POST' && sent.url().endsWith('/api/open-path'),
  );
  await open.click();
  expect((await request).postDataJSON()).toMatchObject({ path: PATH });

  // Scrolled to the top of the pane, the line leaves room only below it.
  await page.getByTestId('composer-card').hover();
  await expect(button).toHaveCount(0);
  await path.evaluate((code) => {
    let pane = code.parentElement!;
    while (!/auto|scroll/.test(getComputedStyle(pane).overflowY)) {
      pane = pane.parentElement!;
    }
    // Room to scroll that far, below the last message.
    (pane.lastElementChild as HTMLElement).style.paddingBottom = '2000px';
    pane.scrollTop += code.getBoundingClientRect().top - pane.getBoundingClientRect().top - 50;
  });
  await path.hover({ position: { x: 20, y: 8 } });
  await expect(open).toBeVisible();
  const firstLine = await path.evaluate((code) => code.getClientRects()[0]!.bottom);
  expect((await button.boundingBox())!.y).toBeGreaterThanOrEqual(firstLine - 6);

  await page.locator('pre', { hasText: 'make open-url' }).hover();
  await expect(button).toHaveAccessibleName('Copy code');
  await expect(open).toHaveCount(0);
  await copy();
  expect(await clipboard()).toBe('make dev\nmake open-url');

  await page.getByTestId('composer-card').hover();
  await expect(button).toHaveCount(0);
});
