import { expect, test, type Page } from '@playwright/test';
import { useManualEventControl } from './support/app';

/**
 * A click on the board selects an item and opens its comments, and a double-click
 * edits it instead. Only a real layout has a drawer that covers the drawing and
 * a view that moves away from it.
 */

/** Put every node of the mock's board in one lane, in a group. */
async function putInLane(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await real(input, init);
      const url = input instanceof Request ? input.url : String(input);
      // A poll that finds the board unchanged is answered with no body.
      if (!/\/board(\?|$)/.test(url) || response.status !== 200) {
        return response;
      }
      const body = (await response.json()) as {
        board: { nodes: object[]; lanes: object[]; groups: object[] };
      };
      body.board.groups = [{ id: 'host', label: 'Host', group: null }];
      body.board.lanes = [{ id: 'delta', label: 'Delta', group: 'host' }];
      body.board.nodes = body.board.nodes.map((node) => ({ ...node, lane: 'delta', group: null }));
      return Response.json(body);
    };
  });
}

test('a click opens the comments beside what is selected, and empty space closes them', async ({
  page,
}) => {
  await useManualEventControl(page);
  await putInLane(page);
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  await expect(page.getByTestId('board-view')).toHaveAttribute('aria-busy', 'false');
  const drawer = page.getByTestId('board-comment-drawer');
  const target = page.getByTestId('board-comment-target');

  // The lane's band shows that it is selected; its header has no outline.
  const header = page.getByTestId('board-lane-header');
  await header.click();
  await expect(target).toHaveText('Delta');
  const band = page.getByRole('group', { name: 'Delta', exact: true });
  await expect(band).toHaveCSS('outline-style', 'solid');
  await expect(header).toHaveCSS('outline-style', 'none');
  await expect(page.getByTestId('board-view')).toBeFocused();

  // The lowest node is moved clear of the drawer.
  const last = page.getByTestId('board-node').last();
  await last.click();
  await expect(last).toHaveAttribute('data-threads-open', 'true');
  await expect(async () => {
    const node = (await last.boundingBox())!;
    const top = (await drawer.boundingBox())!.y;
    expect(node.y + node.height).toBeLessThanOrEqual(top);
  }).toPass({ timeout: 5_000 });

  // The frame lets a click through as empty space.
  const frame = (await page.getByRole('group', { name: 'Host', exact: true }).boundingBox())!;
  const view = (await page.getByTestId('board-view').boundingBox())!;
  await page.mouse.click(frame.x + 4, Math.max(frame.y, view.y) + 60);
  await expect(drawer).toHaveCount(0);
  await expect(page.getByTestId('board-node-toolbar')).toHaveCount(0);
});

test('a double-click edits what it is on, and opens no comments', async ({ page }) => {
  await useManualEventControl(page);
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  await expect(page.getByTestId('board-view')).toHaveAttribute('aria-busy', 'false');
  // The lowest: a drawer opened by its first click would cover it.
  await page.getByTestId('board-node').last().dblclick({ delay: 40 });
  await expect(page.getByRole('textbox', { name: 'Node name' })).toBeFocused();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('board-comment-drawer')).toHaveCount(0);
});

test('the toolbar goes once the pointer has left it and what it acts on, and the marks stay', async ({
  page,
}) => {
  await useManualEventControl(page);
  await putInLane(page);
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  await expect(page.getByTestId('board-view')).toHaveAttribute('aria-busy', 'false');

  for (const [item, toolbar] of [
    [page.getByTestId('board-node').first(), page.getByTestId('board-node-toolbar')],
    [page.getByTestId('board-lane-header'), page.getByTestId('board-lane-toolbar')],
    [page.getByTestId('board-group-name'), page.getByTestId('board-group-toolbar')],
    [page.getByTestId('board-edge-label').first(), page.getByTestId('board-edge-toolbar')],
  ] as const) {
    await item.click();
    await expect(item).toHaveAttribute('data-threads-open', 'true');
    // The view has come to rest beside the drawer.
    await page.waitForTimeout(500);
    await item.hover();
    await page.waitForTimeout(1200);
    await expect(toolbar).toHaveCSS('opacity', '1');

    // On the toolbar it stays too, and so it does on the way there.
    await toolbar.getByRole('button', { name: 'Threads' }).hover();
    await page.waitForTimeout(1200);
    await expect(toolbar).toHaveCSS('opacity', '1');

    await page.getByTestId('board-comment-drawer').hover();
    await expect(toolbar).toHaveCSS('opacity', '0');
    await expect(toolbar).toHaveCSS('pointer-events', 'none');
    await expect(item).toHaveAttribute('data-selected', 'true');

    await item.hover();
    await expect(toolbar).toHaveCSS('opacity', '1');
  }
});
