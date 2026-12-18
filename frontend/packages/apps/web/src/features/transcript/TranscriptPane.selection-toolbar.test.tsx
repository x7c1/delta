/**
 * The selection toolbar: selecting text in a message offers Quote and Thread
 * instead of arming a branch by itself, follows the selection however it was
 * made, and takes `Q` / `B` only when the setting asks for it.
 *
 * Shared fixtures live in TranscriptPane.testkit.tsx.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MAIN_THREAD_ID } from '@delta/api-mocks';
import { useComposerStore } from '../../store/composerStore';
import {
  DEFAULT_SELECTION_SHORTCUTS,
  useSettingsStore,
} from '../../store/settingsStore';
import {
  renderPane,
  resetTranscriptPaneState,
  server,
} from './TranscriptPane.testkit';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** The user turn the mock main thread opens with. */
const USER_TEXT = 'What is a delta?';
const USER_UUID = 'uuid-u1';

/**
 * Select the whole text of `element` programmatically — no mouse event at all
 * — and announce it the way the browser does, with `selectionchange`.
 */
function selectTextOf(element: Element): void {
  act(() => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
}

/** Collapse the selection and announce it. */
function collapseSelection(): void {
  act(() => {
    window.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
  });
}

/** Render the pane and select the opening user turn's text. */
async function renderAndSelect(): Promise<void> {
  renderPane();
  const message = await screen.findByText(USER_TEXT);
  selectTextOf(message);
  await screen.findByTestId('selection-toolbar');
}

/**
 * Press a shortcut once the toolbar listens for it. The toolbar learns of the
 * selection on the next animation frame, outside `act`, so its keydown
 * listener is attached by a passive effect that can still be pending when the
 * toolbar first shows; a press before then is ignored and changes nothing, so
 * pressing again until one is handled is safe.
 */
async function pressHandledKey(key: string): Promise<void> {
  await waitFor(() => {
    expect(pressKey(key).defaultPrevented).toBe(true);
  });
}

function pressKey(key: string, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

const draft = () => useComposerStore.getState().drafts[MAIN_THREAD_ID] ?? '';

describe('TranscriptPane selection toolbar', () => {
  beforeEach(() => {
    resetTranscriptPaneState();
    useSettingsStore.setState({
      selectionShortcuts: DEFAULT_SELECTION_SHORTCUTS,
    });
  });
  afterEach(() => {
    window.getSelection()?.removeAllRanges();
  });

  it('shows Quote and Thread for a mouse selection without arming a branch', async () => {
    renderPane();
    const message = await screen.findByText(USER_TEXT);
    selectTextOf(message);
    fireEvent.mouseUp(message);

    const toolbar = await screen.findByTestId('selection-toolbar');
    expect(
      screen.getByRole('button', { name: 'Quote' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Thread' }),
    ).toBeInTheDocument();
    expect(toolbar).toHaveAttribute('role', 'toolbar');
    expect(useComposerStore.getState().branchOrigin).toBeNull();
  });

  it('follows a selection made without the mouse, and goes when it collapses', async () => {
    await renderAndSelect();
    expect(useComposerStore.getState().branchOrigin).toBeNull();

    collapseSelection();

    await waitFor(() =>
      expect(screen.queryByTestId('selection-toolbar')).toBeNull(),
    );
  });

  it('ignores a selection outside the message bodies', async () => {
    renderPane();
    await screen.findByText(USER_TEXT);
    const outside = document.createElement('p');
    outside.textContent = 'not in the transcript';
    document.body.appendChild(outside);
    try {
      selectTextOf(outside);
      // Let the frame the toolbar reads the selection on pass.
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(screen.queryByTestId('selection-toolbar')).toBeNull();
    } finally {
      outside.remove();
    }
  });

  it('arms the pending branch from the selection when Thread is pressed', async () => {
    await renderAndSelect();

    fireEvent.click(screen.getByRole('button', { name: 'Thread' }));

    expect(useComposerStore.getState().branchOrigin).toEqual({
      parentThreadId: MAIN_THREAD_ID,
      semanticParentUuid: USER_UUID,
      locatorQuote: USER_TEXT,
    });
    expect(screen.queryByTestId('selection-toolbar')).toBeNull();
    // The composer takes focus, so the branch's message can be typed at once.
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
  });

  it('puts the caret at the end of an untouched draft on Thread, leaving the draft as it is', async () => {
    useComposerStore.setState({ drafts: { [MAIN_THREAD_ID]: 'my note' } });
    await renderAndSelect();

    fireEvent.click(screen.getByRole('button', { name: 'Thread' }));

    expect(useComposerStore.getState().branchOrigin).not.toBeNull();
    expect(draft()).toBe('my note');
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe('my note'.length);
    expect(textarea.selectionEnd).toBe('my note'.length);
  });

  it('keeps the caret where the user left it on Thread', async () => {
    useComposerStore.setState({ drafts: { [MAIN_THREAD_ID]: 'my note' } });
    renderPane();
    const textarea = (await screen.findByRole(
      'textbox',
    )) as HTMLTextAreaElement;
    act(() => {
      textarea.focus();
      textarea.setSelectionRange(2, 2);
      textarea.blur();
    });
    selectTextOf(await screen.findByText(USER_TEXT));
    await screen.findByTestId('selection-toolbar');

    fireEvent.click(screen.getByRole('button', { name: 'Thread' }));

    expect(useComposerStore.getState().branchOrigin).not.toBeNull();
    expect(draft()).toBe('my note');
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe(2);
    expect(textarea.selectionEnd).toBe(2);
  });

  it('adds the selection to the draft as a quote when Quote is pressed', async () => {
    useComposerStore.setState({ drafts: { [MAIN_THREAD_ID]: 'my note' } });
    await renderAndSelect();

    fireEvent.click(screen.getByRole('button', { name: 'Quote' }));

    expect(useComposerStore.getState().branchOrigin).toBeNull();
    expect(draft()).toBe(`my note\n> ${USER_TEXT}\n`);
    expect(screen.queryByTestId('selection-toolbar')).toBeNull();
    // The caret is put after the quote, in the composer.
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe(draft().length);
  });

  it('keeps the selection when a toolbar button is pressed with the mouse', async () => {
    await renderAndSelect();

    const mouseDown = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      screen.getByRole('button', { name: 'Quote' }).dispatchEvent(mouseDown);
    });

    expect(mouseDown.defaultPrevented).toBe(true);
  });

  describe('shortcuts', () => {
    it('leaves Q and B alone while the setting is off (the default)', async () => {
      expect(useSettingsStore.getState().selectionShortcuts).toBe(false);
      await renderAndSelect();

      expect(pressKey('q').defaultPrevented).toBe(false);
      expect(pressKey('b').defaultPrevented).toBe(false);

      expect(draft()).toBe('');
      expect(useComposerStore.getState().branchOrigin).toBeNull();
      expect(screen.getByTestId('selection-toolbar')).toBeInTheDocument();
    });

    it('quotes with Q when the setting is on', async () => {
      useSettingsStore.setState({ selectionShortcuts: true });
      await renderAndSelect();

      await pressHandledKey('q');

      expect(draft()).toBe(`> ${USER_TEXT}\n`);
      expect(useComposerStore.getState().branchOrigin).toBeNull();
    });

    it('threads with B when the setting is on', async () => {
      useSettingsStore.setState({ selectionShortcuts: true });
      await renderAndSelect();

      await pressHandledKey('b');

      expect(useComposerStore.getState().branchOrigin).toEqual({
        parentThreadId: MAIN_THREAD_ID,
        semanticParentUuid: USER_UUID,
        locatorQuote: USER_TEXT,
      });
      expect(draft()).toBe('');
      expect(document.activeElement).toBe(screen.getByRole('textbox'));
    });

    it('does nothing while focus is in the composer, even with the setting on', async () => {
      useSettingsStore.setState({ selectionShortcuts: true });
      await renderAndSelect();
      const textarea = screen.getByRole('textbox');

      expect(pressKey('q', textarea).defaultPrevented).toBe(false);
      expect(pressKey('b', textarea).defaultPrevented).toBe(false);

      expect(draft()).toBe('');
      expect(useComposerStore.getState().branchOrigin).toBeNull();
    });

    it('ignores the keys with a modifier', async () => {
      useSettingsStore.setState({ selectionShortcuts: true });
      await renderAndSelect();
      const event = new KeyboardEvent('keydown', {
        key: 'b',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.body.dispatchEvent(event);
      });

      expect(event.defaultPrevented).toBe(false);
      expect(useComposerStore.getState().branchOrigin).toBeNull();
    });
  });
});
