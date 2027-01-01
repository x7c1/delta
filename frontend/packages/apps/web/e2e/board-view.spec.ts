import { expect, test, type Page } from '@playwright/test';
import { useManualEventControl } from './support/app';
import { openBoard, waitForBoard, waitForStillView } from './support/board';

/**
 * The board pane keeps where the reader panned and zoomed to for each board:
 * after another tab and after a reload it comes back as it was left. Only a
 * real layout gives the drawing a view to keep.
 */

function transform(page: Page): Promise<string> {
  return page.locator('.react-flow__viewport').evaluate((view) => (view as HTMLElement).style.transform);
}

/** The drawing's transform once its view is at rest (see `waitForStillView`). */
async function still(page: Page): Promise<string> {
  await waitForStillView(page);
  return transform(page);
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
      // The pane revalidates the listing every few seconds, and the mock
      // answers `304`, with no body, while it is unchanged: the listing the
      // pane holds, with the second board in it, stays.
      if (!/\/boards(\?|$)/.test(url) || response.status !== 200) {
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
  await openBoard(page);
  const tabs = page.getByRole('tablist').getByRole('tab');
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  const fitted = await still(page);

  // The first view has all of the drawing, with a margin round it.
  const drawing = (await page.getByTestId('board-view').boundingBox())!;
  const bounds = (await page.locator('.delta-board-bounds').boundingBox())!;
  const margin = 0.04 * drawing.width;
  expect(bounds.x - drawing.x).toBeGreaterThan(margin);
  expect(drawing.x + drawing.width - bounds.x - bounds.width).toBeGreaterThan(margin);

  await page.mouse.move(drawing.x + drawing.width / 2, drawing.y + drawing.height / 2);
  await page.mouse.wheel(0, -200);
  // `mouse.wheel` does not wait for the page to handle the wheel: wait for the
  // step to start before waiting for the view to come to rest.
  await expect.poll(() => transform(page)).not.toBe(fitted);
  const zoomed = await still(page);
  expect(zoomed).not.toBe(fitted);

  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  // The second board is laid out for the first time here.
  await waitForBoard(page);
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  expect(await still(page)).not.toBe(zoomed);
  await tabs.nth(0).click();
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await waitForBoard(page);
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  expect(await still(page)).toBe(zoomed);

  await page.reload();
  await waitForBoard(page);
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  expect(await still(page)).toBe(zoomed);
});

test('a board smaller than the pane is fitted at its own size, not enlarged', async ({ page }) => {
  await useManualEventControl(page);
  // Room for the mock's board at well over its own size.
  await page.setViewportSize({ width: 3200, height: 2400 });
  await page.goto('/');
  await openBoard(page);
  await expect(page.getByTestId('board-node').first()).toBeVisible();
  const zoom = async () => /scale\((.+)\)/.exec(await still(page))?.[1];
  expect(await zoom()).toBe('1');

  await page.getByRole('button', { name: 'Zoom In' }).click();
  expect(Number(await zoom())).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Fit View' }).click();
  expect(await zoom()).toBe('1');
});

test('the zoom goes in round steps, and back to the board’s own size at a click', async ({ page }) => {
  await useManualEventControl(page);
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto('/');
  await openBoard(page);
  const node = page.getByTestId('board-node').first();
  await expect(node).toBeVisible();
  await waitForStillView(page);
  const percent = page.getByRole('button', { name: /, zoom to 100%$/ });
  await percent.click();
  await expect(percent).toHaveText('100');

  await page.getByRole('button', { name: 'Zoom In' }).click();
  await expect(percent).toHaveText('110');
  await page.getByRole('button', { name: 'Zoom Out' }).click();
  await expect(percent).toHaveText('100');

  // A notch of the wheel is a step too, about the pointer: the node's corner stays there.
  const before = (await node.boundingBox())!;
  await page.mouse.move(before.x + 1, before.y + 1);
  for (const zoom of ['90', '80', '70', '60', '50', '45']) {
    await page.mouse.wheel(0, 120);
    await expect(percent).toHaveText(zoom);
  }
  const after = (await node.boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  expect(after.width / before.width).toBeCloseTo(0.45, 2);

  await percent.click();
  await expect(percent).toHaveText('100');
});

test('a tab’s × goes with the pointer after a click, and shows on keyboard focus', async ({ page }) => {
  await useManualEventControl(page);
  await addSecondBoard(page);
  await page.goto('/');
  await openBoard(page);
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
  await openBoard(page);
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

/**
 * Serve the mock's boards with `groups` and `lanes`, each node in the lane or
 * the group `placeOf` gives for its id, or in none. `drawing` stands in for the
 * mock's own nodes and edges.
 */
async function putIn(
  page: Page,
  groups: { id: string; label: string; group?: string }[],
  lanes: { id: string; label: string; group?: string }[],
  placeOf: Record<string, string>,
  drawing?: { nodes: { id: string; label: string }[]; edges: { id: string; from: string; to: string }[] },
): Promise<void> {
  await page.addInitScript(
    ([groups, lanes, placeOf, drawing]) => {
      const among = (all: { id: string }[], id: string | undefined) =>
        all.some((item) => item.id === id) ? id : null;
      const real = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await real(input, init);
        const url = input instanceof Request ? input.url : String(input);
        const method = input instanceof Request ? input.method : (init?.method ?? 'GET');
        if (method !== 'GET' || !/\/board\?/.test(url) || !response.ok) {
          return response;
        }
        const body = (await response.json()) as { board: { nodes: { id: string }[] } };
        const nodes = (drawing?.nodes ?? body.board.nodes).map((node) => ({
          note: null,
          ...node,
          lane: among(lanes, placeOf[node.id]),
          group: among(groups, placeOf[node.id]),
        }));
        return Response.json(
          {
            ...body,
            board: {
              ...body.board,
              groups: groups.map((group) => ({ group: null, ...group })),
              lanes: lanes.map((lane) => ({ group: null, ...lane })),
              nodes,
              ...(drawing && { edges: drawing.edges.map((edge) => ({ label: null, ...edge })) }),
            },
          },
          { headers: response.headers },
        );
      };
    },
    [groups, lanes, placeOf, drawing] as const,
  );
}

test('a board with lanes shows them as columns in order, each node in its own', async ({ page }) => {
  await useManualEventControl(page);
  await putIn(
    page,
    [],
    [
      { id: 'person', label: 'Person' },
      { id: 'delta', label: 'Delta' },
      { id: 'agent', label: 'Agent' },
    ],
    { browser: 'person', server: 'delta', store: 'delta', pane: 'agent', transcript: 'agent' },
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await openBoard(page);
  await expect(page.getByTestId('board-node')).toHaveCount(5);
  await waitForStillView(page);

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
  // the drawing's empty space, which adds a node to that lane.
  await page.mouse.dblclick(
    lanes.Person.x + lanes.Person.width / 2,
    lanes.Person.y + lanes.Person.height - 20,
  );
  await expect(page.getByTestId('board-node')).toHaveCount(6);
  await expect(page.getByRole('textbox', { name: 'Node name' })).toBeFocused();
});

test('a board with groups shows each as a frame around what it holds', async ({ page }) => {
  await useManualEventControl(page);
  await putIn(
    page,
    [
      { id: 'host', label: 'Host', group: 'network' },
      { id: 'network', label: 'Network' },
    ],
    [
      { id: 'delta', label: 'Delta', group: 'host' },
      { id: 'agent', label: 'Agent', group: 'host' },
    ],
    { server: 'delta', store: 'delta', pane: 'agent', transcript: 'network' },
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await openBoard(page);
  await expect(page.getByTestId('board-node')).toHaveCount(5);
  await waitForStillView(page);

  type Box = { x: number; y: number; width: number; height: number };
  const box = async (name: string) => (await page.getByRole('group', { name, exact: true }).boundingBox())!;
  const nodeBox = async (label: string) =>
    (await page.getByTestId('board-node').filter({ hasText: label }).boundingBox())!;
  const within = (inner: Box, outer: Box) =>
    inner.x > outer.x &&
    inner.x + inner.width < outer.x + outer.width &&
    inner.y > outer.y &&
    inner.y + inner.height < outer.y + outer.height;
  const apart = (one: Box, other: Box) =>
    one.x >= other.x + other.width ||
    other.x >= one.x + one.width ||
    one.y >= other.y + other.height ||
    other.y >= one.y + one.height;
  const [network, host] = [await box('Network'), await box('Host')];
  const [delta, agent] = [await box('Delta'), await box('Agent')];

  expect(within(host, network)).toBe(true);
  expect(within(delta, host)).toBe(true);
  expect(within(agent, host)).toBe(true);
  for (const label of ['delta-server', 'SQLite']) {
    expect(within(await nodeBox(label), delta), label).toBe(true);
  }
  expect(within(await nodeBox('Agent pane'), agent)).toBe(true);
  expect(within(await nodeBox('Transcript'), network)).toBe(true);
  expect(apart(await nodeBox('Transcript'), host)).toBe(true);
  expect(apart(await nodeBox('Browser'), network)).toBe(true);

  // A frame lets the pointer through beside its name: a click on it selects
  // nothing, and a double-click adds a node there.
  const name = page.getByTestId('board-group-name').filter({ hasText: 'Host' });
  await name.click();
  await expect(page.getByTestId('board-group-toolbar')).toBeVisible();
  // The frame shows that it is selected; its name gets no outline of its own.
  await expect(page.getByRole('group', { name: 'Host', exact: true })).toHaveCSS('border-top-style', 'solid');
  await expect(name).toHaveCSS('outline-style', 'none');
  const beside = { x: host.x + 4, y: host.y + host.height - 4 };
  await page.mouse.click(beside.x, beside.y);
  await expect(page.getByTestId('board-group-toolbar')).toHaveCount(0);
  await page.mouse.dblclick(beside.x, beside.y);
  await expect(page.getByTestId('board-node')).toHaveCount(6);
  await expect(page.getByRole('textbox', { name: 'Node name' })).toBeFocused();
});

test('a board with several large groups in one group shows them on more than one row', async ({ page }) => {
  await useManualEventControl(page);
  const names = ['Orders', 'Stock', 'Payments', 'Shipping', 'Notices', 'Reports'];
  const steps = names.flatMap((name) => ['in', 'work', 'out'].map((step) => ({ name, id: `${name}-${step}` })));
  await putIn(
    page,
    [{ id: 'system', label: 'System' }, ...names.map((name) => ({ id: name, label: name, group: 'system' }))],
    [],
    Object.fromEntries(steps.map(({ name, id }) => [id, name])),
    {
      nodes: steps.map(({ id }) => ({ id, label: id })),
      edges: names.flatMap((name) => [
        { id: `${name}-1`, from: `${name}-in`, to: `${name}-work` },
        { id: `${name}-2`, from: `${name}-in`, to: `${name}-out` },
      ]),
    },
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await openBoard(page);
  await expect(page.getByTestId('board-node')).toHaveCount(steps.length);
  await waitForStillView(page);

  const box = async (name: string) => (await page.getByRole('group', { name, exact: true }).boundingBox())!;
  const system = await box('System');
  const frames = await Promise.all(names.map(box));
  const [first, last] = [frames[0], frames[frames.length - 1]];
  expect(frames[1].x).toBeGreaterThan(first.x + first.width);
  expect(frames[1].y).toBeCloseTo(first.y, 0);
  expect(last.y).toBeGreaterThan(first.y + first.height);
  for (const [index, frame] of frames.entries()) {
    expect(frame.x + frame.width, names[index]).toBeLessThan(system.x + system.width);
    expect(frame.y + frame.height, names[index]).toBeLessThan(system.y + system.height);
  }
  expect(system.width / system.height).toBeLessThan(2.25);
});

test('a person adds two lanes and moves a node into one of them', async ({ page }) => {
  await useManualEventControl(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await openBoard(page);
  await expect(page.getByTestId('board-node')).toHaveCount(5);
  await waitForStillView(page);
  await expect(page.getByTestId('board-lane')).toHaveCount(0);

  for (const name of ['Person', 'Delta']) {
    await page.getByRole('button', { name: 'Add a lane' }).click();
    await expect(page.getByRole('textbox', { name: 'Lane name' })).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    // The toolbar appears only once the lane is written.
    await expect(page.getByTestId('board-lane-toolbar')).toBeVisible();
  }
  await expect(page.getByTestId('board-lane')).toHaveCount(2);
  await waitForStillView(page);

  const node = page.getByTestId('board-node').filter({ hasText: 'delta-server' });
  await node.click();
  // The lane button, a menu's, lines up with the plain buttons beside it.
  const buttons = await page
    .getByTestId('board-node-toolbar')
    .getByRole('button')
    .evaluateAll((all) =>
      all.map((button) => {
        const box = button.getBoundingClientRect();
        const icon = button.querySelector('svg')!.getBoundingClientRect();
        const middle = icon.y + icon.height / 2 - box.y - box.height / 2;
        return { top: box.y, width: box.width, height: box.height, iconOff: Math.round(middle) };
      }),
    );
  expect(buttons).toHaveLength(5);
  for (const button of buttons) {
    expect(button).toEqual({ ...buttons[0], iconOff: 0 });
  }
  await page.getByRole('button', { name: 'Lane', exact: true }).click();
  // One item is marked at a time, the same way by the pointer and by the keys,
  // whichever moved last.
  const marked = () =>
    page.getByRole('menuitemradio').evaluateAll((items) =>
      items
        .map((item) => ({ name: item.textContent, style: getComputedStyle(item) }))
        .filter(({ style }) => style.backgroundColor !== 'rgba(0, 0, 0, 0)')
        .map(({ name, style }) => `${name} ${style.backgroundColor}`),
    );
  const person = page.getByRole('menuitemradio', { name: 'Person' });
  await person.hover();
  // `rgb(`: opaque, once the background has finished fading in.
  await expect.poll(marked).toEqual([expect.stringMatching(/^Person rgb\(/)]);
  const mark = (await marked())[0].replace('Person ', '');
  await page.keyboard.press('ArrowDown');
  await expect.poll(marked).toEqual([`Delta ${mark}`]);
  await expect(page.getByRole('menuitemradio', { name: 'Delta' })).toHaveCSS('outline-style', 'none');
  await person.hover({ position: { x: 5, y: 5 } });
  await expect.poll(marked).toEqual([`Person ${mark}`]);
  await page.getByRole('menuitemradio', { name: 'Delta' }).click();

  const band = page.getByRole('group', { name: 'Delta', exact: true });
  await expect(async () => {
    const [at, lane] = [(await node.boundingBox())!, (await band.boundingBox())!];
    expect(at.x).toBeGreaterThan(lane.x);
    expect(at.x + at.width).toBeLessThan(lane.x + lane.width);
    expect(at.y).toBeGreaterThan(lane.y);
    expect(at.y + at.height).toBeLessThan(lane.y + lane.height);
    // The view follows the node, so the person sees it there.
    const pane = (await page.getByTestId('board-view').boundingBox())!;
    expect(at.x).toBeGreaterThan(pane.x);
    expect(at.x + at.width).toBeLessThan(pane.x + pane.width);
  }).toPass({ timeout: 5_000 });

  // The pointer reaches a lane's header behind the nodes and edges: a click
  // selects the lane, and a double-click then opens its name.
  await page.getByRole('button', { name: 'Fit View' }).click();
  await waitForStillView(page);
  const header = band.getByTestId('board-lane-header');
  await header.click();
  await expect(page.getByTestId('board-lane-toolbar')).toBeVisible();
  await header.dblclick();
  await expect(page.getByRole('textbox', { name: 'Lane name' })).toHaveValue('Delta');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('board-lane-toolbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('board-lane-toolbar')).toHaveCount(0);

  // A drag from the header pans the drawing, and selects nothing.
  await page.getByRole('button', { name: 'Fit View' }).click();
  await waitForStillView(page);
  const from = (await header.boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 70, from.y + from.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  await expect(async () => {
    const to = (await band.boundingBox())!;
    expect(to.x - from.x).toBeCloseTo(60, 0);
    expect(to.y - from.y).toBeCloseTo(40, 0);
  }).toPass({ timeout: 5_000 });
  await expect(page.getByTestId('board-lane-toolbar')).toHaveCount(0);
});

test('a person adds a group and puts a node in it', async ({ page }) => {
  await useManualEventControl(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await openBoard(page);
  await expect(page.getByTestId('board-node')).toHaveCount(5);
  await waitForStillView(page);
  await expect(page.getByTestId('board-group')).toHaveCount(0);

  await page.getByRole('button', { name: 'Add a group' }).click();
  await expect(page.getByRole('textbox', { name: 'Group name' })).toBeFocused();
  await page.keyboard.type('Server side');
  await page.keyboard.press('Enter');
  // The toolbar appears only once the group is written.
  await expect(page.getByTestId('board-group-toolbar')).toBeVisible();

  const node = page.getByTestId('board-node').filter({ hasText: 'delta-server' });
  await page.getByRole('button', { name: 'Fit View' }).click();
  await waitForStillView(page);
  await node.click();
  await page.getByRole('button', { name: 'Group', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Server side' }).click();

  const frame = page.getByRole('group', { name: 'Server side', exact: true });
  await expect(async () => {
    const [at, around] = [(await node.boundingBox())!, (await frame.boundingBox())!];
    expect(at.x).toBeGreaterThan(around.x);
    expect(at.x + at.width).toBeLessThan(around.x + around.width);
    expect(at.y).toBeGreaterThan(around.y);
    expect(at.y + at.height).toBeLessThan(around.y + around.height);
  }).toPass({ timeout: 5_000 });

  // The name takes a double-click, which opens it in place, within the frame.
  // The node's toolbar, just above the node, is over the name until it goes.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Fit View' }).click();
  await waitForStillView(page);
  // The first click selects it and opens its comments, beside which the view rests.
  await page.getByTestId('board-group-name').click();
  await waitForStillView(page);
  await page.getByTestId('board-group-name').dblclick();
  const input = page.getByRole('textbox', { name: 'Group name' });
  await expect(input).toHaveValue('Server side');
  await waitForStillView(page);
  const [typed, around] = [(await input.boundingBox())!, (await frame.boundingBox())!];
  expect(typed.x).toBeGreaterThan(around.x);
  expect(typed.x + typed.width).toBeLessThan(around.x + around.width);
});

// The drawing off the pane by one of its left corners: the least movement would
// bring what is added under the column of buttons there.
for (const [corner, down] of [
  ['bottom', 1],
  ['top', -1],
] as const) {
  test(`what is added at the ${corner} left is named clear of the columns of buttons`, async ({
    page,
  }) => {
    await useManualEventControl(page);
    await page.setViewportSize({ width: 1400, height: 800 });
    await page.goto('/');
    await openBoard(page);
    const pane = (await page.locator('.delta-board .react-flow').boundingBox())!;
    const zoom = page.locator('.delta-board-zoom');
    const tools = page.getByTestId('board-tools');

    for (const tool of ['add-node', 'add-lane', 'add-group']) {
      await zoom.getByRole('button', { name: 'Fit View' }).click();
      await waitForStillView(page);
      const from = pane.y + (down > 0 ? 10 : pane.height - 10);
      for (let drag = 0; drag < 2; drag += 1) {
        await page.mouse.move(pane.x + pane.width - 10, from);
        await page.mouse.down();
        await page.mouse.move(pane.x + 70, from + down * (pane.height - 20), { steps: 5 });
        await page.mouse.up();
      }
      await tools.locator(`[data-tool="${tool}"]`).click();
      const input = page.locator('.delta-board input:focus');
      await expect(input).toBeVisible();
      await waitForStillView(page);
      const box = (await input.boundingBox())!;
      for (const column of [tools, zoom]) {
        const buttons = (await column.boundingBox())!;
        const covered =
          box.x < buttons.x + buttons.width &&
          box.y < buttons.y + buttons.height &&
          box.y + box.height > buttons.y;
        expect(covered, tool).toBe(false);
      }
      await page.keyboard.press('Escape');
      await expect(input).toHaveCount(0);
      await waitForStillView(page);
    }
  });
}
