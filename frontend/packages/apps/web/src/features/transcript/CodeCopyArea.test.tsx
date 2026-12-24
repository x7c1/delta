import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiClient } from '@delta/api-client';
import { ApiProvider } from '../../data/apiContext';
import { useNotificationStore } from '../../store/notificationStore';
import { AssistantMarkdown } from './AssistantMarkdown';
import { HIDE_DELAY_MS, SHOW_DELAY_MS } from './CodeCopyArea';

/** Copying code out of a reply. Where the button sits needs a real layout: see the e2e suite. */

const TEXT = 'The image is `/tmp/a.png`, by `make shot` in `src/shot.ts:3`.\n\n```sh\nmake dev\nmake open-url\n```';
const writeText = vi.fn<(text: string) => Promise<void>>();

const client = new ApiClient({ baseUrl: '' });
const getOpenablePath = vi.spyOn(client, 'getOpenablePath');
const openPath = vi.spyOn(client, 'openPath');

const openButton = () => screen.queryByTestId('open-path');
const button = () => screen.queryByTestId('copy-code');
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
async function rest(element: Element) {
  fireEvent.mouseOver(element);
  await wait(SHOW_DELAY_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockReset().mockResolvedValue();
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  getOpenablePath.mockReset().mockResolvedValue({ openable: false });
  openPath.mockReset().mockResolvedValue();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiProvider client={client}>
        <AssistantMarkdown text={TEXT} cwd="/work" />
      </ApiProvider>
    </QueryClientProvider>,
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('CodeCopyArea', () => {
  it('copies the inline code the pointer rests on, and says so for a moment', async () => {
    await rest(screen.getByText('/tmp/a.png'));
    expect(button()).toHaveAccessibleName('Copy code');
    fireEvent.click(button()!);
    await wait(0);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('/tmp/a.png');
    expect(button()).toHaveAccessibleName('Copied');
    await wait(1500);
    expect(button()).toHaveAccessibleName('Copy code');
  });

  it('copies a whole block, without the line break that ends it', async () => {
    await rest(screen.getByText(/make dev/));
    fireEvent.click(button()!);
    expect(writeText).toHaveBeenCalledTimes(0);
    await wait(0);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('make dev\nmake open-url');
  });

  it('opens a path the server can open, from the directory of the reply', async () => {
    getOpenablePath.mockResolvedValue({ openable: true });
    await rest(screen.getByText('src/shot.ts:3'));
    await wait(10);
    fireEvent.click(openButton()!);
    fireEvent.click(openButton()!);
    await wait(0);
    expect(openPath).toHaveBeenCalledExactlyOnceWith({ path: 'src/shot.ts:3', base: '/work' });
  });

  it('opens another path while the first is still opening', async () => {
    getOpenablePath.mockResolvedValue({ openable: true });
    openPath.mockReturnValue(new Promise(() => {}));
    for (const path of ['/tmp/a.png', 'src/shot.ts:3']) {
      await rest(screen.getByText(path));
      await wait(10);
      fireEvent.click(openButton()!);
    }
    expect(openPath.mock.calls.map(([target]) => target.path)).toEqual([
      '/tmp/a.png',
      'src/shot.ts:3',
    ]);
  });

  it('offers to open neither a path that is not there nor other code', async () => {
    await rest(screen.getByText('/tmp/a.png'));
    await wait(10);
    expect(getOpenablePath).toHaveBeenCalledOnce();
    expect(openButton()).toBeNull();

    await rest(screen.getByText('make shot'));
    await rest(screen.getByText(/make dev/));
    await wait(10);
    expect(getOpenablePath).toHaveBeenCalledOnce();
  });

  it('says that opening failed even after the button is gone', async () => {
    getOpenablePath.mockResolvedValue({ openable: true });
    let fail: (reason: Error) => void = () => {};
    openPath.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    const code = screen.getByText('/tmp/a.png');
    await rest(code);
    await wait(10);
    fireEvent.click(openButton()!);
    fireEvent.mouseDown(code);
    expect(openButton()).toBeNull();
    fail(new Error('refused'));
    await wait(0);
    expect(JSON.stringify(useNotificationStore.getState())).toContain('refused');
  });

  it('says when the copy failed', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    await rest(screen.getByText('/tmp/a.png'));
    fireEvent.click(button()!);
    await wait(0);
    expect(button()).toHaveAccessibleName('Copy failed');
  });

  it('waits for the pointer to rest, and outlasts it long enough to be reached', async () => {
    const code = screen.getByText('/tmp/a.png');
    fireEvent.mouseOver(code);
    await wait(SHOW_DELAY_MS - 1);
    expect(button()).toBeNull();
    fireEvent.mouseOver(code.parentElement!);
    await wait(1_000);
    expect(button()).toBeNull();

    await rest(code);
    fireEvent.mouseOver(code.parentElement!);
    await wait(HIDE_DELAY_MS - 1);
    fireEvent.mouseOver(button()!);
    await wait(1_000);
    expect(button()).not.toBeNull();
    fireEvent.mouseOver(code.parentElement!);
    await wait(HIDE_DELAY_MS);
    expect(button()).toBeNull();
  });

  it('stays away while text is being selected', async () => {
    const code = screen.getByText('/tmp/a.png');
    await rest(code);
    fireEvent.mouseDown(code);
    expect(button()).toBeNull();
    fireEvent.mouseOver(screen.getByText('make shot'), { buttons: 1 });
    await wait(1_000);
    expect(button()).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });
});
