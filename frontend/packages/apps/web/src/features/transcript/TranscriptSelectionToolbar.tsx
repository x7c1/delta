import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@delta/ui-kit';
import { useComposerStore } from '../../store/composerStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useOptionalComposerDraftTarget } from '../composer/composerDraftTarget';
import { insertQuote } from '../composer/insertQuote';
import { FLOATING_MENU_CLASS, FLOATING_MENU_ITEM_CLASS } from './floatingCard';
import { isEditableEventTarget } from './isEditableEventTarget';
import { QuoteIcon, StartThreadIcon } from './TextActionIcons';
import { moveToWholePixels, wholeWidth } from './wholePixels';

/**
 * The attribute `MessageItem` puts on a message's body (its rendered blocks,
 * without the timestamp or meta line). A selection counts as "in the
 * transcript" only when it lies inside one such body.
 */
export const MESSAGE_BODY_ATTRIBUTE = 'data-message-body';

/** Gap (px) between the selection's bounding box and the toolbar. */
const TOOLBAR_GAP_PX = 6;

/** What the toolbar acts on: the selected text and the message it lies in. */
interface TranscriptSelection {
  /** The uuid of the message whose body holds the selection. */
  messageUuid: string;
  /** The selected text, trimmed. */
  text: string;
  /** The selection's bounding box, in viewport coordinates. */
  rect: { top: number; bottom: number; left: number };
}

/** The message body element `node` lies in, or `null`. */
function messageBodyOf(node: Node | null): Element | null {
  const element =
    node === null
      ? null
      : node.nodeType === Node.ELEMENT_NODE
        ? (node as Element)
        : node.parentElement;
  return element?.closest(`[${MESSAGE_BODY_ATTRIBUTE}]`) ?? null;
}

/**
 * Read the document selection as a {@link TranscriptSelection}, or `null` when
 * it is collapsed, blank, or not inside exactly one message body under `root`.
 *
 * A selection whose far end sits just past the body — a triple-click paragraph
 * select commonly ends at offset 0 of whatever follows — still counts when the
 * part outside the body is only whitespace: the range is clipped to the body
 * and accepted when the clipped text is the whole selected text.
 */
function readTranscriptSelection(root: HTMLElement): TranscriptSelection | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const text = selection.toString().trim();
  if (!text) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const body =
    messageBodyOf(range.startContainer) ?? messageBodyOf(range.endContainer);
  if (!body || !root.contains(body)) {
    return null;
  }
  const clipped = document.createRange();
  clipped.selectNodeContents(body);
  if (range.compareBoundaryPoints(Range.START_TO_START, clipped) > 0) {
    clipped.setStart(range.startContainer, range.startOffset);
  }
  if (range.compareBoundaryPoints(Range.END_TO_END, clipped) < 0) {
    clipped.setEnd(range.endContainer, range.endOffset);
  }
  if (clipped.toString().trim() !== text) {
    return null;
  }
  const messageUuid = body
    .closest('[data-message-uuid]')
    ?.getAttribute('data-message-uuid');
  if (!messageUuid) {
    return null;
  }
  // jsdom has no layout and no `Range.getBoundingClientRect`; a zero box keeps
  // the toolbar at the pane's top-left there.
  const box =
    typeof clipped.getBoundingClientRect === 'function'
      ? clipped.getBoundingClientRect()
      : null;
  return {
    messageUuid,
    text,
    rect: {
      top: box?.top ?? 0,
      bottom: box?.bottom ?? 0,
      left: box?.left ?? 0,
    },
  };
}

/** Run `callback` on the next frame, or soon after where there are no frames. */
function nextFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(callback, 0);
  return () => clearTimeout(id);
}

export interface TranscriptSelectionToolbarProps {
  /** The transcript's scrolling body: where selections are looked for. */
  bodyRef: RefObject<HTMLDivElement | null>;
  /**
   * Arm a pending branch from `text` selected in the message `messageUuid` —
   * the toolbar's Thread action.
   */
  onThread: (messageUuid: string, text: string) => void;
}

/**
 * A small toolbar shown near the text selected in a transcript message, with
 * two actions:
 *
 * - **Quote** — add the selected text to the composer's draft as a Markdown
 *   quote, at the start of the line after the caret's (see
 *   {@link insertQuote}), and put the caret after it.
 * - **Thread** — arm a pending branch from the selection (`onThread`), then
 *   focus the composer's textarea so the branch's message can be typed at
 *   once. The draft is left as it is, and so is the caret where the user last
 *   left it; a textarea that never held the caret gets it at the end of the
 *   draft.
 *
 * Selecting text does nothing else by itself, so a selection made only to copy
 * stays just that. The toolbar follows the selection itself (`selectionchange`,
 * read on the next frame), not the mouse, so a selection made or extended with
 * the keyboard — Shift+arrows, Ctrl+Shift+arrows — shows and moves it as well.
 * It also follows the body's scroll. It goes when the selection collapses or
 * leaves the transcript, and after either action, until the selection changes
 * again.
 *
 * Rendered in the pane's overlay layer, a sibling of the scrolling body, and
 * positioned against the body's box, so it stays inside the pane and a click
 * on it never reaches the body's dismiss-on-click handling. Pressing a button
 * with the mouse prevents the default of its `mousedown`, so neither focus nor
 * the selection moves before the action reads it.
 *
 * With the "Selection shortcuts" setting on, `Q` and `B` take the same actions
 * while the toolbar is shown — with no modifier, and never while focus is in an
 * editable element. With it off those keys are left alone.
 */
export function TranscriptSelectionToolbar({
  bodyRef,
  onThread,
}: TranscriptSelectionToolbarProps) {
  const [selection, setSelection] = useState<TranscriptSelection | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  // Set by an action: the selection it acted on may still be there, but the
  // toolbar stays away until the selection changes.
  const dismissedRef = useRef(false);
  const target = useOptionalComposerDraftTarget();
  const setDraft = useComposerStore((state) => state.setDraft);
  const shortcutsEnabled = useSettingsStore(
    (state) => state.selectionShortcuts,
  );

  useEffect(() => {
    let cancel: (() => void) | null = null;
    const update = () => {
      cancel = null;
      const root = bodyRef.current;
      // While focus is on one of the toolbar's own buttons (reached with Tab),
      // the selection is left as it was, and so is the toolbar.
      if (
        toolbarRef.current !== null &&
        toolbarRef.current.contains(document.activeElement)
      ) {
        return;
      }
      if (!root || dismissedRef.current) {
        setSelection(null);
        return;
      }
      setSelection(readTranscriptSelection(root));
    };
    const schedule = () => {
      cancel?.();
      cancel = nextFrame(update);
    };
    const onSelectionChange = () => {
      dismissedRef.current = false;
      schedule();
    };
    const body = bodyRef.current;
    document.addEventListener('selectionchange', onSelectionChange);
    body?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancel?.();
      document.removeEventListener('selectionchange', onSelectionChange);
      body?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [bodyRef]);

  // Place the toolbar just above the selection, or below it where there is no
  // room above, kept inside the body's box. Measured after layout so the
  // toolbar's own size is known.
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    const body = bodyRef.current;
    if (!selection || !toolbar || !body) {
      return;
    }
    const bodyBox = body.getBoundingClientRect();
    const width = wholeWidth(toolbar);
    const height = toolbar.offsetHeight;
    const above = selection.rect.top - bodyBox.top - height - TOOLBAR_GAP_PX;
    const below = selection.rect.bottom - bodyBox.top + TOOLBAR_GAP_PX;
    const top = above >= 0 ? above : below;
    const left = selection.rect.left - bodyBox.left;
    moveToWholePixels(toolbar, bodyBox, {
      top: Math.max(0, Math.min(top, bodyBox.height - height)),
      left: Math.max(0, Math.min(left, bodyBox.width - width)),
    });
  }, [selection, bodyRef]);

  const hide = useCallback(() => {
    dismissedRef.current = true;
    setSelection(null);
  }, []);

  const quote = useCallback(
    (text: string) => {
      if (!target) {
        return;
      }
      const textarea = target.textareaRef.current;
      // A textarea that never held the caret reports offset 0; the end of the
      // draft is the honest reading of "wherever the user left off".
      const caret =
        textarea && target.everFocusedRef.current
          ? Math.max(textarea.selectionStart, textarea.selectionEnd)
          : null;
      const draft = useComposerStore.getState().drafts[target.draftKey] ?? '';
      const inserted = insertQuote(draft, caret, text);
      hide();
      // Render the new draft synchronously, so the caret can be put after the
      // quote in the textarea that already shows it.
      flushSync(() => setDraft(target.draftKey, inserted.next));
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(inserted.caret, inserted.caret);
      }
    },
    [hide, setDraft, target],
  );

  const thread = useCallback(
    (current: TranscriptSelection) => {
      hide();
      // Render the armed branch synchronously, so focus lands on the textarea
      // shown with it.
      flushSync(() => onThread(current.messageUuid, current.text));
      const textarea = target?.textareaRef.current;
      if (!target || !textarea) {
        return;
      }
      if (target.everFocusedRef.current) {
        // Keep the caret where the user left it, whatever focusing does to it.
        const { selectionStart, selectionEnd, selectionDirection } = textarea;
        textarea.focus();
        textarea.setSelectionRange(
          selectionStart,
          selectionEnd,
          selectionDirection ?? undefined,
        );
      } else {
        // A textarea that never held the caret reports offset 0; put the
        // caret at the end of the draft, as Quote does.
        textarea.focus();
        const end = textarea.value.length;
        textarea.setSelectionRange(end, end);
      }
    },
    [hide, onThread, target],
  );

  useEffect(() => {
    if (!shortcutsEnabled || selection === null) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.defaultPrevented ||
        isEditableEventTarget(event.target)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'q' && target) {
        event.preventDefault();
        quote(selection.text);
      } else if (key === 'b') {
        event.preventDefault();
        thread(selection);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutsEnabled, selection, quote, thread, target]);

  if (selection === null) {
    return null;
  }
  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Selected text"
      aria-orientation="vertical"
      data-testid="selection-toolbar"
      // Above the pinned top region (`z-20`, in the body), since a selection
      // near the top of the pane puts the toolbar over it.
      className={`${FLOATING_MENU_CLASS} pointer-events-auto absolute z-30`}
      // Keep the selection (and focus) where they are when a button is pressed
      // with the mouse, so the action reads the text the user selected.
      onMouseDown={(event) => event.preventDefault()}
    >
      {target && (
        <Button
          size="sm"
          variant="ghost"
          className={FLOATING_MENU_ITEM_CLASS}
          aria-keyshortcuts={shortcutsEnabled ? 'Q' : undefined}
          onClick={() => quote(selection.text)}
        >
          <QuoteIcon size={16} className="text-fg-muted" />
          Quote
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        className={FLOATING_MENU_ITEM_CLASS}
        aria-keyshortcuts={shortcutsEnabled ? 'B' : undefined}
        onClick={() => thread(selection)}
      >
        <StartThreadIcon size={16} className="text-fg-muted" />
        Thread
      </Button>
    </div>
  );
}
