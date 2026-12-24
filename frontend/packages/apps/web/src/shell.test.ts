import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINUX_SHELL, MACOS_SHELL, reportTitleBarColors } from './shell';

describe('reportTitleBarColors', () => {
  const postMessage = vi.fn();
  const root = document.documentElement;

  beforeEach(() => {
    vi.stubGlobal('webkit', { messageHandlers: { titleBarColors: { postMessage } } });
    root.style.setProperty('--delta-color-surface-elevated', ' 234 221 190');
    root.style.setProperty('--delta-color-fg', '67 41 11');
    root.style.setProperty('--delta-color-border', '203 175 118');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    postMessage.mockReset();
    root.removeAttribute('style');
    delete root.dataset.shell;
  });

  it('sends the Linux shell the background, the text and the border', () => {
    root.dataset.shell = LINUX_SHELL;
    reportTitleBarColors();
    expect(postMessage).toHaveBeenCalledExactlyOnceWith('234 221 190;67 41 11;203 175 118');
  });

  it('sends nothing in another shell or the browser', () => {
    reportTitleBarColors();
    root.dataset.shell = MACOS_SHELL;
    reportTitleBarColors();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('does nothing in a Linux shell that does not listen', () => {
    vi.unstubAllGlobals();
    root.dataset.shell = LINUX_SHELL;
    expect(reportTitleBarColors).not.toThrow();
  });
});
