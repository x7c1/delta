import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { AssistantMarkdown } from './AssistantMarkdown';
import { HIDE_DELAY_MS, SHOW_DELAY_MS } from './CodeCopyArea';

/** Copying code out of a reply. Where the button sits needs a real layout: see the e2e suite. */

const TEXT = 'The image is `/tmp/a.png`, by `make shot`.\n\n```sh\nmake dev\nmake open-url\n```';
const writeText = vi.fn<(text: string) => Promise<void>>();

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
  render(<AssistantMarkdown text={TEXT} />);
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
