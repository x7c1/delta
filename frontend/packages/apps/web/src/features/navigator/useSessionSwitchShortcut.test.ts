/**
 * The session switch hook brings the session it moves to into view: it hands
 * the target's index in the ordered ids to `scrollToIndex`, once per move, and
 * never when the key goes nowhere.
 *
 * jsdom lays out nothing, so the scroll is checked as the call it makes, not
 * as pixels. The pane's wiring of this call to the list's virtualizer is
 * checked in NavigatorPane.session-switch.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { SessionId } from '@delta/model';
import { LINUX_SHELL } from '../../shell';
import { useNavStore } from '../../store/navStore';
import { useSessionSwitchShortcut } from './useSessionSwitchShortcut';

const IDS: readonly SessionId[] = ['alpha', 'beta', 'gamma'];

/** Dispatch a Ctrl+Tab (or, with `shift`, Ctrl+Shift+Tab) keydown on the page. */
function pressCtrlTab(shift = false): void {
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Tab',
        code: 'Tab',
        ctrlKey: true,
        shiftKey: shift,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

function renderShortcut(ids: readonly SessionId[]) {
  const scrollToIndex = vi.fn<(index: number) => void>();
  renderHook(() => useSessionSwitchShortcut(ids, scrollToIndex));
  return scrollToIndex;
}

beforeEach(() => {
  document.documentElement.dataset.shell = LINUX_SHELL;
  useNavStore.setState({ focusedSessionId: null, activeThreadId: null });
});

afterEach(() => {
  delete document.documentElement.dataset.shell;
});

describe('useSessionSwitchShortcut scroll', () => {
  it('scrolls to the next row on Ctrl+Tab from a middle row', () => {
    useNavStore.setState({ focusedSessionId: 'beta' });
    const scrollToIndex = renderShortcut(IDS);

    pressCtrlTab();

    expect(useNavStore.getState().focusedSessionId).toBe('gamma');
    expect(scrollToIndex).toHaveBeenCalledTimes(1);
    expect(scrollToIndex).toHaveBeenCalledWith(2);
  });

  it('scrolls to the previous row on Ctrl+Shift+Tab from a middle row', () => {
    useNavStore.setState({ focusedSessionId: 'beta' });
    const scrollToIndex = renderShortcut(IDS);

    pressCtrlTab(true);

    expect(useNavStore.getState().focusedSessionId).toBe('alpha');
    expect(scrollToIndex).toHaveBeenCalledTimes(1);
    expect(scrollToIndex).toHaveBeenCalledWith(0);
  });

  it('scrolls once per move', () => {
    useNavStore.setState({ focusedSessionId: 'alpha' });
    const scrollToIndex = renderShortcut(IDS);

    pressCtrlTab();
    pressCtrlTab();
    pressCtrlTab(true);

    expect(scrollToIndex.mock.calls).toEqual([[1], [2], [1]]);
  });

  it('scrolls to the first row on Ctrl+Tab with no focused session', () => {
    const scrollToIndex = renderShortcut(IDS);

    pressCtrlTab();

    expect(useNavStore.getState().focusedSessionId).toBe('alpha');
    expect(scrollToIndex).toHaveBeenCalledTimes(1);
    expect(scrollToIndex).toHaveBeenCalledWith(0);
  });

  it('does not scroll on Ctrl+Tab at the last row', () => {
    useNavStore.setState({ focusedSessionId: 'gamma' });
    const scrollToIndex = renderShortcut(IDS);

    pressCtrlTab();

    expect(useNavStore.getState().focusedSessionId).toBe('gamma');
    expect(scrollToIndex).not.toHaveBeenCalled();
  });

  it('does not scroll on Ctrl+Shift+Tab at the first row', () => {
    useNavStore.setState({ focusedSessionId: 'alpha' });
    const scrollToIndex = renderShortcut(IDS);

    pressCtrlTab(true);

    expect(useNavStore.getState().focusedSessionId).toBe('alpha');
    expect(scrollToIndex).not.toHaveBeenCalled();
  });

  it('does not scroll in an empty list', () => {
    const scrollToIndex = renderShortcut([]);

    pressCtrlTab();
    pressCtrlTab(true);

    expect(useNavStore.getState().focusedSessionId).toBeNull();
    expect(scrollToIndex).not.toHaveBeenCalled();
  });
});
