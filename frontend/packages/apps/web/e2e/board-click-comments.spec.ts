import { expect, test, type Locator, type Page } from '@playwright/test';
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
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      // Only a board read with a board in it: a poll that finds the board
      // unchanged is answered `304` with no body, and a removal `204`.
      if (method !== 'GET' || !/\/board(\?|$)/.test(url) || response.status !== 200) {
        return response;
      }
      const body = (await response.json()) as {
        board: { nodes: object[]; lanes: object[]; groups: object[] };
      };
      body.board.groups = [{ id: 'host', label: 'Host', group: null }];
      body.board.lanes = [{ id: 'delta', label: 'Delta', group: 'host' }];
      body.board.nodes = body.board.nodes.map((node) => ({ ...node, lane: 'delta', group: null }));
      // The same headers, its `ETag` among them, so that the polls after it ask
      // whether the board changed, as they do without the stub.
      const headers = new Headers(response.headers);
      headers.delete('Content-Length');
      return new Response(JSON.stringify(body), { status: response.status, headers });
    };
  });
}

/**
 * A point inside `frame` and in view on the drawing where a click reaches the
 * drawing's empty space: nothing drawn takes it there, the frame included. The
 * pane may be too narrow to show the whole frame, so the point is searched for.
 */
async function emptySpaceIn(page: Page, frame: Locator): Promise<{ x: number; y: number }> {
  const box = (await frame.boundingBox())!;
  const view = (await page.getByTestId('board-view').boundingBox())!;
  const area = {
    left: Math.max(box.x, view.x),
    top: Math.max(box.y, view.y),
    right: Math.min(box.x + box.width, view.x + view.width),
    bottom: Math.min(box.y + box.height, view.y + view.height),
  };
  const found = await page.evaluate(({ left, top, right, bottom }) => {
    for (let y = top + 4; y < bottom - 4; y += 8) {
      for (let x = left + 4; x < right - 4; x += 8) {
        if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) {
          return { x, y };
        }
      }
    }
    return null;
  }, area);
  expect(found, 'empty space inside the frame, in view').not.toBeNull();
  return found!;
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

  // Pointing at a group's name marks its frame, and at a lane's name its band,
  // at once and before any click.
  const frameOf = page.getByRole('group', { name: 'Host', exact: true });
  await expect(frameOf).toHaveCSS('border-top-style', 'dashed');
  await page.getByTestId('board-group-name').hover();
  await expect(frameOf).toHaveCSS('border-top-style', 'solid');
  const header = page.getByTestId('board-lane-header');
  const band = page.getByRole('group', { name: 'Delta', exact: true });
  await expect(band).toHaveCSS('outline-style', 'none');
  await header.hover();
  await expect(frameOf).toHaveCSS('border-top-style', 'dashed');
  await expect(band).toHaveCSS('outline-style', 'solid');
  await expect(band).toHaveCSS('outline-width', '1px');

  // The lane's band shows that its comments are open, more strongly than the
  // pointer's mark, which does not take over while the header is pointed at; its
  // header has no outline.
  await header.click();
  await expect(target).toHaveText('Delta');
  await expect(band).toHaveCSS('outline-style', 'solid');
  await expect(band).toHaveCSS('outline-width', '2px');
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
  const inFrame = await emptySpaceIn(page, page.getByRole('group', { name: 'Host', exact: true }));
  await page.mouse.click(inFrame.x, inFrame.y);
  await expect(drawer).toHaveCount(0);
  await expect(page.getByTestId('board-node-toolbar')).toHaveCount(0);
});

test('a double-click edits only what was already selected', async ({ page }) => {
  await useManualEventControl(page);
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  await expect(page.getByTestId('board-view')).toHaveAttribute('aria-busy', 'false');
  const nodes = page.getByTestId('board-node');
  const count = await nodes.count();
  // The lowest: the drawer its first click opens takes the place it was in.
  const last = nodes.last();
  const at = (await last.boundingBox())!;
  await page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2, { delay: 40 });
  await expect(last).toHaveAttribute('data-threads-open', 'true');
  // The view has come to rest beside the drawer.
  await page.waitForTimeout(500);
  await expect(page.getByRole('textbox', { name: 'Node name' })).toHaveCount(0);
  await expect(nodes).toHaveCount(count);

  await last.dblclick({ delay: 40 });
  await expect(page.getByRole('textbox', { name: 'Node name' })).toBeFocused();
});

test('the toolbar goes once the pointer has left it and what it acts on, and the marks stay', async ({
  page,
}) => {
  // Four items, each waiting out the toolbar's linger twice.
  test.setTimeout(60_000);
  await useManualEventControl(page);
  await putInLane(page);
  // Wide enough for the pane to show the whole group, whose name, at its top
  // left, a narrower pane leaves out of view once the lane is brought into it.
  await page.setViewportSize({ width: 1900, height: 800 });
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

    // Out of the way of the next item, which a toolbar may cover: a lane's name
    // is under the toolbar of the node at the lane's top, say.
    await page.getByTestId('board-comment-drawer').hover();
    await expect(toolbar).toHaveCSS('pointer-events', 'none');
  }
});

test('a click on a badge opens the comments without the toolbar, which a click on the node brings', async ({
  page,
}) => {
  await useManualEventControl(page);
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  await expect(page.getByTestId('board-view')).toHaveAttribute('aria-busy', 'false');
  const node = page
    .getByTestId('board-node')
    .filter({ has: page.getByTestId('board-comment-badge') })
    .first();
  const toolbar = page.getByTestId('board-node-toolbar');

  await node.getByTestId('board-comment-badge').click();
  await expect(page.getByTestId('board-comment-drawer')).toBeVisible();
  await expect(node).toHaveAttribute('data-selected', 'true');
  await expect(toolbar).toHaveCSS('opacity', '0');
  // The view has come to rest beside the drawer.
  await page.waitForTimeout(500);
  await node.hover();
  await expect(toolbar).toHaveCSS('opacity', '0');

  await node.click();
  await expect(toolbar).toHaveCSS('opacity', '1');
});
