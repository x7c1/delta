import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { BoardListResponse } from '@delta/wire-gen';
import { test, expect, type Page } from './support/fixtures';
import { sendMessage, startNewSession } from './support/app';
import { ARTIFACT_DIR } from './support/paths';
import { waitForBoard, waitForBoardNotice } from '../e2e/support/board';

/**
 * A crash stays in the region of the screen it happens in, and reaches the
 * server's log.
 *
 * The board that cannot be drawn has a shape the page was not built for, as a
 * server of another version might send. Scenario `region-crash`: two prompts,
 * each answered.
 */

const BOARD = 'docs/broken.board.json';

/** Give every session one board, answered with `body`. */
async function answerBoard(page: Page, body: unknown): Promise<void> {
  const list: BoardListResponse = {
    boards: [{ state: 'readable', path: BOARD, id: 'b-1', title: 'Broken' }],
    truncated: false,
    version: 'v1',
  };
  await page.route('**/api/sessions/*/boards', (route) => route.fulfill({ json: list }));
  await page.route('**/api/sessions/*/board?*', (route) => route.fulfill({ json: body }));
}

/** The lines about the drawing's crashes in every server log of the run. */
function boardCrashLines(): string[] {
  return fs
    .readdirSync(ARTIFACT_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => /^server(\.\d+)?\.log$/.test(path.basename(file)))
    .flatMap((file) => fs.readFileSync(path.join(ARTIFACT_DIR, file), 'utf8').split('\n'))
    .map(stripVTControlCharacters)
    .filter((line) => line.includes('delta_server::frontend: '))
    .filter((line) => line.includes('operation="region.board-drawing"'));
}

test('a board the page cannot draw leaves the conversation usable, and is logged', async ({
  page,
}) => {
  await answerBoard(page, {
    board: { id: 'b-1', title: 'Broken', lanes: null, nodes: null, edges: null },
    revision: 'r1',
  });
  // The logs of the run are shared, with a retry of this spec too.
  const linesBefore = boardCrashLines().length;
  await page.goto('/');
  await startNewSession(page, 'region-crash please');
  await expect(page.getByText('the first answer', { exact: true })).toBeVisible();
  await page.getByTestId('board-toggle').click();

  const notice = page.getByTestId('board-column').getByTestId('region-notice');
  await waitForBoardNotice(notice, 'This board could not be displayed.');

  // The conversation goes on beside it.
  await sendMessage(page, 'and this one');
  await expect(page.getByText('answered beside the crash', { exact: true })).toBeVisible();
  await expect(page.getByTestId('navigator-list')).toBeVisible();
  await expect(notice).toBeVisible();

  // The crash is the drawing's: the tabs and the way to close stay.
  await expect(page.getByTestId(`board-tab-${BOARD}`)).toBeVisible();
  await page.getByRole('button', { name: 'Close board' }).click();
  await expect(page.getByTestId('board-column')).toHaveCount(0);

  // The dev server's React runs effects twice (StrictMode), so the board throws
  // twice: still one crash, and one line.
  const newLines = () => boardCrashLines().slice(linesBefore);
  await expect.poll(() => newLines().length).toBeGreaterThan(0);
  expect(newLines()).toHaveLength(1);
  const [line] = newLines();
  expect(line).toContain('ERROR');
  expect(line).toMatch(/error="TypeError: /);
  expect(line).toMatch(/ stack="at /);
  expect(line).toMatch(/component_stack="at /);
  expect(line).toMatch(/page_build="v[^"]+"/);
});

test('a board whose code did not load is loaded when tried again', async ({ page }) => {
  await answerBoard(page, {
    board: { id: 'b-1', title: 'Sound', groups: [], lanes: [], nodes: [], edges: [] },
    revision: 'r1',
  });
  let offline = true;
  await page.route('**/BoardPane.tsx*', (route) =>
    offline ? route.abort() : route.continue(),
  );
  await page.goto('/');
  await startNewSession(page, 'region-crash please');
  await page.getByTestId('board-toggle').click();
  const notice = page.getByTestId('region-notice');
  await waitForBoardNotice(notice);

  offline = false;
  await notice.getByRole('button', { name: 'Try again' }).click();

  await expect(page.getByTestId(`board-tab-${BOARD}`)).toBeVisible();
  await waitForBoard(page);
});
