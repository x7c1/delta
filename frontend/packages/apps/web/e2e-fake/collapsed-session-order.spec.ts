import type { Page } from '@playwright/test';
import type { SessionsResponse } from '@delta/wire-gen';
import { test, expect } from './support/fixtures';
import { startNewSessionFromRail, waitForSettledApp } from './support/app';

/**
 * With the navigator collapsed, sessions are a column of tiles told apart by
 * their position, so a session started there gets a tile below every open
 * session, and the tiles already there keep their places.
 *
 * Scenario `first-send`: the fake answers the first prompt after a beat and
 * ends the turn, so every session the spec starts stays open.
 *
 * The suite shares one server, so earlier specs may have left sessions open,
 * and the rail also shows a closed session while it is focused. The order is
 * therefore checked over the tiles of the sessions the server lists as live
 * alone.
 */

const SESSION_COUNT = 3;

/** The ids of the sessions the server lists as live: open, or starting. */
async function liveSessionIds(page: Page): Promise<Set<string>> {
  const response = await page.request.get('/api/sessions');
  expect(response.ok()).toBe(true);
  const { sessions } = (await response.json()) as SessionsResponse;
  return new Set(
    sessions
      .filter(
        (item) =>
          item.open ||
          item.session.status === 'spawning' ||
          item.session.status === 'preparing',
      )
      .map((item) => item.session.id),
  );
}

/** The session ids of the rail's tiles of live sessions, top to bottom. */
async function openTileIds(page: Page): Promise<string[]> {
  const live = await liveSessionIds(page);
  const tiles = await page
    .getByTestId('navigator-rail')
    .locator('li[data-session-id]')
    .evaluateAll((items) =>
      items.map((item) => (item as HTMLElement).dataset.sessionId ?? ''),
    );
  return tiles.filter((id) => live.has(id));
}

/** The session id of the rail's focused tile. */
async function focusedTileId(page: Page): Promise<string | null> {
  return page
    .getByTestId('navigator-rail')
    .locator('li[data-session-id]:has(> button[aria-current="true"])')
    .getAttribute('data-session-id');
}

test('a session started with the list collapsed gets a tile below the open ones', async ({
  page,
}) => {
  await page.goto('/');
  await waitForSettledApp(page);
  await page
    .getByRole('button', { name: 'Collapse the session list' })
    .click();
  await expect(page.getByTestId('navigator-rail')).toBeVisible();

  for (let n = 0; n < SESSION_COUNT; n += 1) {
    const before = await openTileIds(page);
    await startNewSessionFromRail(page, `first-send collapsed ${n}`);

    // The workspace focuses the new session as soon as its send is accepted;
    // its tile is the last of the open ones, and the others are as they were.
    await expect
      .poll(async () => {
        const after = await openTileIds(page);
        const focused = await focusedTileId(page);
        return { after, focused };
      })
      .toEqual({
        after: [...before, expect.any(String)],
        focused: expect.any(String),
      });
    const after = await openTileIds(page);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after[after.length - 1]).toBe(await focusedTileId(page));
    // It is in view, however many tiles the column holds.
    await expect(
      page
        .getByTestId('navigator-rail')
        .locator('button[aria-current="true"]'),
    ).toBeInViewport();
  }
});
