import { expect, test, type Page } from '@playwright/test';
import { useManualEventControl } from './support/app';

/**
 * The board pane keeps where the reader panned and zoomed to for each board:
 * after another tab and after a reload it comes back as it was left. Only a
 * real layout gives the drawing a view to keep.
 */

function transform(page: Page): Promise<string> {
  return page.locator('.react-flow__viewport').evaluate((view) => (view as HTMLElement).style.transform);
}

/** The drawing's transform once it has stopped moving. */
async function settled(page: Page): Promise<string> {
  let last = '';
  await expect(async () => {
    const now = await transform(page);
    const same = now === last;
    last = now;
    expect(same).toBe(true);
  }).toPass({ intervals: [300], timeout: 5_000 });
  return last;
}

/** Give the session a second board: the mock's one again, under another path. */
async function addSecondBoard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const first = encodeURIComponent('docs/request-flow.board.json');
      if (url.includes('second.board.json')) {
        const original = url.replace('second.board.json', first);
        return real(input instanceof Request ? new Request(original, input) : original, init);
      }
      const response = await real(input, init);
      if (!/\/boards(\?|$)/.test(url)) {
        return response;
      }
      const body = (await response.json()) as { boards: Record<string, unknown>[] };
      body.boards.push({ ...body.boards[0], path: 'second.board.json', title: 'Second' });
      return Response.json(body);
    };
  });
}

test('a board comes back as it was panned and zoomed', async ({ page }) => {
  await useManualEventControl(page);
  await addSecondBoard(page);
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  const tabs = page.getByRole('tablist').getByRole('tab');
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  const fitted = await settled(page);

  const drawing = (await page.getByTestId('board-view').boundingBox())!;
  await page.mouse.move(drawing.x + drawing.width / 2, drawing.y + drawing.height / 2);
  await page.mouse.wheel(0, -200);
  const zoomed = await settled(page);
  expect(zoomed).not.toBe(fitted);

  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  expect(await settled(page)).not.toBe(zoomed);
  await tabs.nth(0).click();
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  expect(await settled(page)).toBe(zoomed);

  await page.reload();
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  expect(await settled(page)).toBe(zoomed);
});

test('a board smaller than the pane is fitted at its own size, not enlarged', async ({ page }) => {
  await useManualEventControl(page);
  // Room for the mock's board at well over its own size.
  await page.setViewportSize({ width: 3200, height: 2400 });
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  const zoom = async () => /scale\((.+)\)/.exec(await settled(page))?.[1];
  expect(await zoom()).toBe('1');

  await page.getByRole('button', { name: 'Zoom In' }).click();
  expect(Number(await zoom())).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Fit View' }).click();
  expect(await zoom()).toBe('1');
});

test('a tab’s × goes with the pointer after a click, and shows on keyboard focus', async ({ page }) => {
  await useManualEventControl(page);
  await addSecondBoard(page);
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  const tab = page.getByTestId('board-tab-second.board.json');
  const cross = page.getByTestId('board-tab-delete-second.board.json');
  await tab.click();
  await expect(cross).toBeVisible();
  // The click left the focus on the tab, which alone does not keep the `×`.
  await page.getByTestId('board-view').hover();
  await expect(tab).toBeFocused();
  await expect(cross).toBeHidden();

  await page.keyboard.press('Shift+Tab');
  await expect(cross).toBeHidden();
  // By way of the first tab's own `×`.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(tab).toBeFocused();
  await expect(cross).toBeVisible();
});

test('a node with a note keeps its text centred by its glyphs', async ({ page }) => {
  await useManualEventControl(page);
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  const node = page.getByTestId('board-node').filter({ hasText: 'the web UI' });
  await expect(node).toBeVisible();
  // The space under the last line's glyphs is trimmed as the space over the
  // first's is (`text-box`), so both lines are shorter than their line height.
  const [label, note] = await node.locator('.whitespace-pre').evaluateAll((lines) =>
    lines.map((line) => ({
      height: (line as HTMLElement).offsetHeight,
      lineHeight: parseFloat(getComputedStyle(line).lineHeight),
    })),
  );
  expect(label.height).toBeLessThan(label.lineHeight);
  expect(note.height).toBeLessThan(note.lineHeight);
});

/** Serve the mock's boards with `lanes`, each node in the lane `laneOf` gives for its id, or in none. */
async function putInLanes(
  page: Page,
  lanes: { id: string; label: string }[],
  laneOf: Record<string, string>,
): Promise<void> {
  await page.addInitScript(
    ([lanes, laneOf]) => {
      const real = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await real(input, init);
        const url = input instanceof Request ? input.url : String(input);
        const method = input instanceof Request ? input.method : (init?.method ?? 'GET');
        if (method !== 'GET' || !/\/board\?/.test(url) || !response.ok) {
          return response;
        }
        const body = (await response.json()) as { board: { nodes: { id: string }[] } };
        const nodes = body.board.nodes.map((node) => ({ ...node, lane: laneOf[node.id] ?? null }));
        return Response.json(
          { ...body, board: { ...body.board, lanes, nodes } },
          { headers: response.headers },
        );
      };
    },
    [lanes, laneOf] as const,
  );
}

test('a board with lanes shows them as columns in order, each node in its own', async ({ page }) => {
  await useManualEventControl(page);
  await putInLanes(
    page,
    [
      { id: 'person', label: 'Person' },
      { id: 'delta', label: 'Delta' },
      { id: 'agent', label: 'Agent' },
    ],
    { browser: 'person', server: 'delta', store: 'delta', pane: 'agent', transcript: 'agent' },
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.getByTestId('board-toggle').click();
  await expect(page.getByTestId('board-node')).toHaveCount(5);
  await settled(page);

  const box = async (name: string) => (await page.getByRole('group', { name, exact: true }).boundingBox())!;
  const lanes = { Person: await box('Person'), Delta: await box('Delta'), Agent: await box('Agent') };
  expect(lanes.Person.x + lanes.Person.width).toBeLessThanOrEqual(lanes.Delta.x + 1);
  expect(lanes.Delta.x + lanes.Delta.width).toBeLessThanOrEqual(lanes.Agent.x + 1);
  const laneOfNode = {
    Browser: lanes.Person,
    'delta-server': lanes.Delta,
    SQLite: lanes.Delta,
    'Agent pane': lanes.Agent,
    Transcript: lanes.Agent,
  };
  for (const [label, lane] of Object.entries(laneOfNode)) {
    const node = (await page.getByTestId('board-node').filter({ hasText: label }).boundingBox())!;
    expect(node.x, label).toBeGreaterThan(lane.x);
    expect(node.x + node.width, label).toBeLessThan(lane.x + lane.width);
    expect(node.y, label).toBeGreaterThan(lane.y);
    expect(node.y + node.height, label).toBeLessThan(lane.y + lane.height);
  }

  // The bottom of the first lane has no node: a double-click there is one on
  // the drawing's empty space, which adds a node.
  await page.mouse.dblclick(
    lanes.Person.x + lanes.Person.width / 2,
    lanes.Person.y + lanes.Person.height - 20,
  );
  await expect(page.getByTestId('board-node')).toHaveCount(6);
  await expect(page.getByRole('textbox', { name: 'Node name' })).toBeFocused();
});
