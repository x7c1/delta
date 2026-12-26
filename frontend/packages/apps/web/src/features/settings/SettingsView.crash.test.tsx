/**
 * A settings category that cannot be displayed: the category is remembered, so
 * its crash must leave the list to choose another from.
 *
 * Shared fixtures live in SettingsView.testkit.tsx.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { consoleSink } from '../../reporting/consoleSink';
import { useSettingsStore } from '../../store/settingsStore';
import {
  findList,
  renderSettings,
  resetSettingsState,
  server,
  unstubGlobals,
} from './SettingsView.testkit';

vi.mock('../../reporting/consoleSink', () => ({ consoleSink: vi.fn() }));
vi.mock('./storage/StorageSection', () => ({
  StorageSection: () => {
    throw new Error('the storage section crashed');
  },
}));

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetSettingsState();
  // React writes a caught crash to the console.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(unstubGlobals);
afterEach(() => vi.restoreAllMocks());
afterAll(() => server.close());

it('leaves the list, and shows another category chosen from it', async () => {
  useSettingsStore.setState({ activeCategory: 'storage' });
  renderSettings();

  expect(screen.getByText('Storage could not be displayed.')).toBeInTheDocument();
  expect(
    vi.mocked(consoleSink).mock.calls.map(([{ operation }]) => operation),
  ).toEqual(['region.settings-category']);
  expect(vi.mocked(consoleSink).mock.calls[0][0].details).toMatchObject({
    category: 'storage',
  });

  fireEvent.click(screen.getByTestId('settings-category-launch-options'));

  expect(await findList()).toBeInTheDocument();
  expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();
});
