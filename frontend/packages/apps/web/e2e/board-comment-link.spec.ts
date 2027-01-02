import { test, expect, type Locator, type Page } from '@playwright/test';
import { useManualEventControl } from './support/app';
import { openBoard, waitForBoard, waitForStillView } from './support/board';

/**
 * A comment the agent wrote on a board links the conversation to the board:
 * clicking it opens the pane on that node with the comment drawer open and the
 * node in view, clear of the drawer, and the discussion scrolled to that
 * comment. Where the drawing and the discussion end up needs a real layout,
 * which the unit tests do not have.
 */

const PATH = 'docs/request-flow.board.json';

/**
 * Add a reply on the node `id` of the board, with its notice, to the
 * conversation: the second of the discussion's thirty comments.
 */
async function addAgentReply(page: Page, id: string): Promise<void> {
  await page.addInitScript(
    ({ path, node }) => {
      const real = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const target = { kind: 'node', node: { id: node, label: 'Transcript' } };
        const at = '2026-12-20T02:00:00Z';
        if (/\/board\/discussions\/t-1(\?|$)/.test(url)) {
          // Late enough that the drawer is open before it grows to them.
          await new Promise((resolve) => setTimeout(resolve, 500));
          const comments = Array.from({ length: 30 }, (_, index) => ({
            author: index % 2 === 0 ? 'person' : 'agent',
            written_at: at,
            body: `Comment ${index + 1}`,
          }));
          return Response.json({
            id: 't-1',
            target,
            started_at: at,
            awaiting_reply: false,
            resolved: false,
            comments,
          });
        }
        if (/\/board\/discussions(\?|$)/.test(url)) {
          const entry = {
            id: 't-1',
            target,
            comments: 30,
            unread: false,
            awaiting_reply: false,
            resolved: false,
            last_author: 'agent',
            last_written_at: at,
          };
          return Response.json({ discussions: [entry] });
        }
        const response = await real(input, init);
        if (!/\/messages(\?|$)/.test(url) || !response.ok) {
          return response;
        }
        const body = (await response.json()) as { messages: Record<string, unknown>[] };
        const last = body.messages.at(-1)!;
        const add = (uuid: string, role: string, content: unknown[]) =>
          body.messages.push({
            ...last,
            uuid,
            role,
            content,
            seq: Number(last.seq) + body.messages.length,
          });
        add('bc-1', 'user', [
          {
            type: 'text',
            text: `<delta-board-notice>New comments on the board ${path}. Read them with \`delta-board comments ${path}\` and reply in their discussions, not in this conversation.</delta-board-notice>`,
          },
        ]);
        add('bc-2', 'assistant', [
          {
            type: 'tool_use',
            id: 'bc-use',
            name: 'Bash',
            input: { command: `delta-board reply ${path} t-1 --body "It holds the lines the agent wrote."` },
          },
        ]);
        add('bc-3', 'user', [
          {
            type: 'tool_result',
            tool_use_id: 'bc-use',
            is_error: false,
            content: `replied in discussion t-1 on node ${node} "Transcript"\nboard: ${path}\ncomment 2: It holds the lines the agent wrote.`,
          },
        ]);
        return new Response(JSON.stringify(body), {
          status: response.status,
          headers: response.headers,
        });
      };
    },
    { path: PATH, node: id },
  );
}

/**
 * Click `link`, and wait until the comment it links to is marked and in view.
 * The mark lasts a second, less than drawing the board may take on a loaded
 * machine, so it is watched for on every frame from before the click.
 */
async function followToComment(page: Page, link: Locator): Promise<void> {
  const marked = page.waitForFunction(
    () =>
      document
        .querySelectorAll('[data-testid="board-comment"]')[1]
        ?.getAttribute('data-revealed') === 'true',
    undefined,
    { polling: 'raf' },
  );
  await link.click();
  await marked;
  await waitForBoard(page);
  await expect(page.getByTestId('board-comment').nth(1)).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('board-comment').last()).not.toBeInViewport();
}

/** Whether the node labelled `label` is wholly inside the drawing. */
async function expectInDrawing(page: Page, label: string): Promise<void> {
  const node = page.getByTestId('board-node').filter({ hasText: label });
  await expect(async () => {
    const box = (await node.boundingBox())!;
    const drawing = (await page.getByTestId('board-view').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(drawing.x);
    // The tabs float over the drawing's top.
    const tabs = (await page.getByTestId('board-tabs').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
    expect(box.x + box.width).toBeLessThanOrEqual(drawing.x + drawing.width);
    expect(box.y + box.height).toBeLessThanOrEqual(drawing.y + drawing.height);
  }).toPass({ timeout: 5_000 });
}

test('a board comment in the conversation opens the board on its node', async ({ page }) => {
  await useManualEventControl(page);
  await addAgentReply(page, 'transcript');
  await page.setViewportSize({ width: 1400, height: 600 });
  await page.goto('/');

  await expect(page.getByText(`New comments on the board ${PATH}`, { exact: true })).toBeVisible();
  const link = page.getByRole('button', { name: /^Show on the board: It holds/ });
  await expect(link).toBeVisible();
  await expect(page.getByTestId('board-pane')).toHaveCount(0);

  // With the pane closed: it opens on the node.
  await followToComment(page, link);
  await expect(page.getByTestId('board-comment-drawer')).toContainText('Transcript');
  await expectInDrawing(page, 'Transcript');

  // With the drawer already there and scrolled away, the click scrolls back.
  await page.getByTestId('board-comment').last().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('board-comment').nth(1)).not.toBeInViewport();
  await followToComment(page, link);

  // With the pane open and the drawer closed, the click opens it again.
  await page.getByRole('button', { name: 'Close comments' }).click();
  await expect(page.getByTestId('board-comment-drawer')).toHaveCount(0);
  await followToComment(page, link);
  await expect(page.getByTestId('board-comment-drawer')).toContainText('Transcript');
  await expectInDrawing(page, 'Transcript');
});

test('the drawer opened by a badge leaves its node in view as it grows', async ({ page }) => {
  await useManualEventControl(page);
  await addAgentReply(page, 'transcript');
  await page.setViewportSize({ width: 1400, height: 600 });
  await page.goto('/');
  await openBoard(page);
  const node = page.getByTestId('board-node').filter({ hasText: 'Transcript' });
  await expect(node).toBeVisible();
  const zoom = () =>
    page
      .locator('.react-flow__viewport')
      .evaluate((view) => new DOMMatrix(getComputedStyle(view).transform).a);
  const before = (await node.boundingBox())!;
  const zoomBefore = await zoom();

  // The least and the greatest zoom of every frame from here on.
  await page.evaluate(() => {
    const seen = { min: Infinity, max: 0 };
    Object.assign(window, { seenZoom: seen });
    const view = document.querySelector('.react-flow__viewport')!;
    const look = () => {
      const zoom = new DOMMatrix(getComputedStyle(view).transform).a;
      seen.min = Math.min(seen.min, zoom);
      seen.max = Math.max(seen.max, zoom);
      requestAnimationFrame(look);
    };
    look();
  });
  await node.getByTestId('board-comment-badge').click();
  await expect(page.getByTestId('board-comment').last()).toBeInViewport();
  const drawer = (await page.getByTestId('board-comment-drawer').boundingBox())!;
  // The drawer covers the place the node was at.
  expect(before.y + before.height).toBeGreaterThan(drawer.y);
  await expectInDrawing(page, 'Transcript');
  const seen = await page.evaluate(
    () => (window as unknown as { seenZoom: { min: number; max: number } }).seenZoom,
  );
  expect(seen.min).toBeCloseTo(zoomBefore, 3);
  expect(seen.max).toBeCloseTo(zoomBefore, 3);

  // Once the reader has moved the drawing, a resize leaves it where it is.
  const drawing = (await page.getByTestId('board-view').boundingBox())!;
  // From under the row of tabs, which takes the pointer.
  await page.mouse.move(drawing.x + drawing.width - 15, drawing.y + 60);
  await page.mouse.down();
  await page.mouse.move(drawing.x + drawing.width - 15, drawing.y + 260, { steps: 5 });
  await page.mouse.up();
  const moved = (await node.boundingBox())!;
  expect(moved.y).toBeGreaterThan(drawer.y);
  await page.setViewportSize({ width: 1400, height: 560 });
  await expect
    .poll(async () => (await page.getByTestId('board-view').boundingBox())!.height)
    .toBeLessThan(drawing.height);
  // React Flow learns the pane's new size a frame after the layout that gives
  // it, and a reveal that followed it would start in the frame after that.
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      ),
  );
  await waitForStillView(page);
  expect((await node.boundingBox())!.y).toBeCloseTo(moved.y, 0);
});

test('the empty comment input lines up with the empty composer', async ({ page }) => {
  await useManualEventControl(page);
  await addAgentReply(page, 'transcript');
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await openBoard(page);
  const node = page.getByTestId('board-node').filter({ hasText: 'Transcript' });
  await node.getByTestId('board-comment-badge').click();

  const input = (await page.getByTestId('board-comment-card').boundingBox())!;
  const composer = (await page.getByTestId('composer-card').boundingBox())!;
  expect(input.y).toBeCloseTo(composer.y, 0);
  expect(input.y + input.height).toBeCloseTo(composer.y + composer.height, 0);
});

test('the drawer’s top edge is dragged to give the drawing more room', async ({ page }) => {
  await useManualEventControl(page);
  await addAgentReply(page, 'transcript');
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await openBoard(page);
  const badge = page.getByTestId('board-comment-badge').first();
  await badge.click();
  const drawer = page.getByTestId('board-comment-drawer');
  const last = page.getByTestId('board-comment').last();
  await expect(last).toBeInViewport({ ratio: 1 });
  const heights = async () => ({
    drawer: (await drawer.boundingBox())!.height,
    drawing: (await page.getByTestId('board-view').boundingBox())!.height,
  });
  const before = await heights();
  // Only the comments scroll: nothing in them makes the pane around scroll too.
  const scrollingAround = () =>
    drawer.evaluate((element) => {
      const found: string[] = [];
      for (let at = element.parentElement; at !== null; at = at.parentElement) {
        const { overflowY } = getComputedStyle(at);
        if (/auto|scroll/.test(overflowY) && at.scrollHeight > at.clientHeight) {
          found.push(`${at.className}: ${at.scrollHeight} > ${at.clientHeight}`);
        }
      }
      return found;
    });
  expect(await scrollingAround()).toEqual([]);

  const edge = (await page.getByRole('separator', { name: 'Resize comments' }).boundingBox())!;
  const at = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 120, { steps: 6 });
  await page.mouse.up();
  const after = await heights();
  expect(after.drawer).toBeCloseTo(before.drawer - 120, -1);
  expect(after.drawing).toBeCloseTo(before.drawing + 120, -1);
  // Still at the newest comment, with the input in view.
  await expect(last).toBeInViewport();
  await expect(page.getByTestId('board-comment-input')).toBeInViewport({ ratio: 1 });

  // Below its least height it stops, and still shows a comment and the input.
  const low = (await drawer.boundingBox())!;
  await page.mouse.move(at.x, low.y);
  await page.mouse.down();
  await page.mouse.move(at.x, low.y + 600, { steps: 6 });
  await page.mouse.up();
  await expect(last).toBeInViewport();
  await expect(page.getByTestId('board-comment-input')).toBeInViewport({ ratio: 1 });
  const least = await heights();
  expect(await scrollingAround()).toEqual([]);

  await page.reload();
  await waitForBoard(page);
  await expect(drawer).toBeVisible();
  expect((await heights()).drawer).toBe(least.drawer);
  await page.getByRole('separator', { name: 'Resize comments' }).dblclick();
  await expect(async () => expect((await heights()).drawer).toBe(before.drawer)).toPass({ timeout: 3_000 });
});

test('a badge opens and closes the comments without the toolbar, which a click on the node brings', async ({
  page,
}) => {
  await useManualEventControl(page);
  await addAgentReply(page, 'transcript');
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await openBoard(page);
  const node = page.getByTestId('board-node').filter({ hasText: 'Transcript' });
  const toolbar = page.getByTestId('board-node-toolbar');

  await node.getByTestId('board-comment-badge').click();
  await expect(page.getByTestId('board-comment-drawer')).toBeVisible();
  await expect(node).toHaveAttribute('data-selected', 'true');
  await expect(toolbar).toHaveCSS('opacity', '0');
  // The view has come to rest beside the drawer.
  await waitForStillView(page);
  await node.hover();
  await expect(toolbar).toHaveCSS('opacity', '0');

  await node.click();
  await expect(toolbar).toHaveCSS('opacity', '1');

  // Pointing at the badge, to close the comments, hides it.
  await node.getByTestId('board-comment-badge').hover();
  await expect(toolbar).toHaveCSS('opacity', '0');
  await node.getByTestId('board-comment-badge').click();
  await expect(page.getByTestId('board-comment-drawer')).toBeHidden();
  await expect(node).not.toHaveAttribute('data-selected');
  await expect(toolbar).toHaveCount(0);
});
