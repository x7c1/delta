/**
 * A new-session tab that cannot be displayed: the tab is remembered, so its
 * crash must leave another to be chosen.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { consoleSink } from '../../reporting/consoleSink';
import { useComposerStore } from '../../store/composerStore';
import { NewSessionPanel } from './NewSessionPanel';
import { NewSessionTabBar } from './NewSessionTabBar';

vi.mock('../../reporting/consoleSink', () => ({ consoleSink: vi.fn() }));
vi.mock('./tabs/PRTab', () => ({
  PRTab: () => {
    throw new Error('the PR tab crashed');
  },
}));
vi.mock('./tabs/DirectoryTab', () => ({
  DirectoryTab: () => <p>the directories</p>,
}));

beforeEach(() => {
  useComposerStore.setState({ newSessionTab: 'pr' });
  // React writes a caught crash to the console.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it('leaves the tab strip, and shows another tab chosen from it', () => {
  render(
    <>
      <NewSessionTabBar />
      <NewSessionPanel />
    </>,
  );

  expect(screen.getByText('This tab could not be displayed.')).toBeInTheDocument();
  expect(vi.mocked(consoleSink).mock.calls).toEqual([
    [
      expect.objectContaining({
        operation: 'region.new-session-tab',
        details: expect.objectContaining({ tab: 'pr' }),
      }),
    ],
  ]);

  fireEvent.click(screen.getByTestId('new-session-tab-directory'));

  expect(screen.getByText('the directories')).toBeInTheDocument();
  expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();
});
