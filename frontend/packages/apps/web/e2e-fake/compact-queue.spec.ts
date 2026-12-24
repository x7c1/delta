import { test, expect } from './support/fixtures';
import { startNewSession, sendMessage } from './support/app';

/**
 * A prompt sent while claude is compacting is queued by claude itself and
 * submitted once the compaction is over. Delta must not type it a second time:
 * the copy would run as another turn, on the main thread.
 *
 * Scenario `compact-queue`: the follow-up lands in `queue_typed_prompt`, which
 * records it as queued; the compaction then finishes (`compact_group`), and
 * after a pause long enough for the server to have ingested its summary, claude
 * submits the queued prompt and answers. The last `await_prompt` answers
 * whatever is typed next — a copy, if the server typed one, and otherwise the
 * prompt this test sends last.
 */
test('a prompt claude queued during a compaction is delivered once', async ({
  page,
}) => {
  await page.goto('/');
  await startNewSession(page, 'compact-queue opening prompt');
  await expect(page.getByText('first turn ack')).toBeVisible({ timeout: 15_000 });

  await sendMessage(page, 'sent during the compaction');
  await expect(page.getByText('answer after compaction')).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId('pending-item')).toHaveCount(0, { timeout: 15_000 });

  await sendMessage(page, 'the next prompt');
  await expect(page.getByText('last turn ack')).toBeVisible({
    timeout: 15_000,
  });
  const prompts = page.locator('article[data-message-uuid]');
  await expect(prompts.filter({ hasText: 'sent during the compaction' })).toHaveCount(1);
  await expect(prompts.filter({ hasText: 'the next prompt' })).toHaveCount(1);
});
