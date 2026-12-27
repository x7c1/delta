import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { Icon, type IconProps } from './Icon';
import { CheckIcon } from './icons';

export type MenuItemTone = 'default' | 'danger';

export interface MenuItem {
  /** Visible, accessible label for the item. */
  label: string;
  /** Tells apart items that may share a label; defaults to `label`. */
  id?: string;
  /** The accessible name, when it says more than `label`, which it contains. */
  name?: string;
  /** A glyph before the label, in a menu that is a choice. */
  icon?: ReactNode;
  /** How many levels the item is indented by, in a menu that is a choice among nested ones. */
  depth?: number;
  /**
   * Given on the items of a menu that is a choice: whether this one is the
   * current choice, which is drawn checked and takes the focus on open.
   */
  checked?: boolean;
  /** Invoked when the item is selected; the menu then closes. */
  onSelect: () => void;
  /** `danger` styles destructive actions; defaults to `default`. */
  tone?: MenuItemTone;
}

export interface MenuProps {
  /** Accessible name for the trigger button (not shown visually). */
  label: string;
  /** Menu entries. With no enabled items the trigger renders disabled. */
  items: MenuItem[];
  /** Force the trigger disabled regardless of items. */
  disabled?: boolean;
  className?: string;
  /**
   * Extra classes for the trigger button itself (the outer `className` lands
   * on the positioning wrapper, which the trigger's own text color does not
   * inherit through). Merged last, so a consumer's utility — e.g. a text
   * color replacing the resting `text-fg-subtle` — wins per the {@link cn}
   * contract.
   */
  triggerClassName?: string;
  /** The trigger's glyph; defaults to the kebab. */
  icon?: ReactNode;
  /** The trigger's tooltip. */
  title?: string;
  /**
   * Where the open panel goes, instead of right-aligned below the trigger: its
   * style, relative to the trigger's box. Called with the panel and the trigger
   * when the menu opens, and again when the function changes while it is open.
   * The panel may still have the style of an earlier call.
   */
  placePanel?: (panel: HTMLElement, trigger: HTMLElement) => CSSProperties;
  /**
   * Notified whenever the panel opens or closes. Lets an enclosing row react to
   * the open state — e.g. lift its stacking order so the dropdown is not painted
   * under a sibling row (needed inside a windowed list, where each row is a
   * `transform`ed stacking context and the panel cannot otherwise escape it).
   */
  onOpenChange?: (open: boolean) => void;
  /**
   * Open the panel when a mouse rests on the trigger, and close it shortly
   * after the pointer leaves the trigger and the panel, instead of waiting for
   * a click. A panel opened this way leaves focus where it was — hovering past
   * a row must not pull focus out of whatever the user is typing in. Touch
   * input ignores hover and keeps tap-to-open, and the keyboard keeps
   * Enter/Space; a panel opened either of those ways still moves focus into
   * itself.
   */
  openOnHover?: boolean;
}

/**
 * How long a hover-opened panel stays open after the pointer leaves it. Long
 * enough to cross the gap between the trigger and the panel, short enough that
 * a pointer moving on reads as closing the menu.
 */
const HOVER_CLOSE_DELAY_MS = 150;

/** How far each level of {@link MenuItem.depth} indents an item, px. */
const INDENT = 16;

/** An item's own look, and what the pointer or the focus adds to it. */
interface ItemTone {
  text: string;
  /** Under the pointer. */
  hover: string;
  /** Reached with the keys: the same as under the pointer. */
  focus: string;
}

const ITEM_TONES: Record<MenuItemTone, ItemTone> = {
  // The default item text uses `text-fg`: slate-700 (the original literal)
  // sat between fg-muted (slate-600) and fg (slate-900); fg matches the
  // "interactive content" convention used by Button. The hover background
  // uses `surface-elevated-hover` (light = slate-100, dark = slate-700),
  // one step darker than the panel's `surface-elevated` base — the
  // dropdown-on-elevated-surface mirror of `surface-sunken-hover`. The
  // danger row uses `text-danger` (rose-600 vs the original red-600 — one
  // hue step but the same intent) with a low-alpha wash of the same token
  // for the hover, matching the Chip/Badge soft-tone pattern.
  default: {
    text: 'text-fg',
    hover: 'hover:bg-surface-elevated-hover',
    focus: 'focus-visible:bg-surface-elevated-hover',
  },
  danger: {
    text: 'text-danger',
    hover: 'hover:bg-danger/10',
    focus: 'focus-visible:bg-danger/10',
  },
};

/** Three dots, one above the other ("kebab"): opens a menu. */
function KebabIcon(props: IconProps) {
  return (
    <Icon {...props} name="kebab">
      <g fill="currentColor" stroke="none">
        <circle cx="12" cy="4.5" r="2.25" />
        <circle cx="12" cy="12" r="2.25" />
        <circle cx="12" cy="19.5" r="2.25" />
      </g>
    </Icon>
  );
}

/**
 * A small, reusable dropdown menu. The trigger is a three-dot (kebab) button
 * unless given another {@link MenuProps.icon}; clicking it toggles a panel (or,
 * with {@link MenuProps.openOnHover}, hovering it opens the panel),
 * right-aligned below the trigger unless {@link MenuProps.placePanel} is given.
 * Click-outside and Escape close the panel, and selecting an item runs its
 * `onSelect` then closes. The up and down arrows, Home and End move the focus
 * between the items. The trigger stops click propagation so it never
 * activates an enclosing row's handler. When disabled (explicitly or because
 * no items are enabled) the trigger is greyed and never opens a panel.
 */
export function Menu({
  label,
  items,
  disabled = false,
  className,
  triggerClassName,
  icon,
  title,
  placePanel,
  onOpenChange,
  openOnHover = false,
}: MenuProps) {
  const [open, setOpen] = useState(false);
  // The open state as of the latest change, readable before React re-renders.
  // A mouse click follows the pointer's arrival within the same burst of input,
  // and a hover open is not necessarily rendered by the time the click arrives,
  // so the event handlers below read this instead of the rendered `open` —
  // otherwise that click would see the panel as shut and toggle it straight
  // back.
  const openRef = useRef(false);
  // Whether the current panel was opened by hovering, which decides both the
  // focus handling below and what a click on the trigger does while it is open.
  const openedByHover = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>();
  // Whether the keys moved last, rather than the pointer. The item under a
  // resting pointer is not marked then, so only one item ever is.
  const [byKeys, setByKeys] = useState(false);

  const isDisabled = disabled || items.length === 0;

  const cancelPendingClose = useCallback(() => {
    if (closeTimer.current !== undefined) {
      clearTimeout(closeTimer.current);
      closeTimer.current = undefined;
    }
  }, []);

  const changeOpen = useCallback((next: boolean) => {
    openRef.current = next;
    setOpen(next);
  }, []);

  const close = useCallback(() => {
    cancelPendingClose();
    changeOpen(false);
  }, [cancelPendingClose, changeOpen]);

  useEffect(() => cancelPendingClose, [cancelPendingClose]);

  // Surface open/close to the parent. `setState` setters are identity-stable, so
  // a parent passing one directly keeps this effect from re-firing each render.
  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    if (open && placePanel !== undefined && panel !== null && trigger !== null) {
      setPanelStyle(placePanel(panel, trigger));
    }
  }, [open, placePanel]);

  // Move focus into the panel on open; restore it to the trigger on close.
  //
  // Only *restore* focus when this panel moved it in — never on the initial
  // mount. Without the `movedFocus` guard, the `else` branch fires on mount
  // (open starts false) and every freshly rendered Menu grabs focus, so right
  // after a page load a kebab trigger shows a focus ring it never earned. With
  // a windowed list that mounts many Menus at once, this is very visible.
  //
  // A hover-opened panel moves no focus, so its close restores none either.
  const movedFocus = useRef(false);
  useEffect(() => {
    if (open) {
      if (!openedByHover.current) {
        const panel = panelRef.current;
        (
          panel?.querySelector<HTMLElement>('[aria-checked="true"]') ??
          panel?.querySelector<HTMLElement>('button')
        )?.focus();
        movedFocus.current = true;
      }
    } else if (movedFocus.current) {
      triggerRef.current?.focus();
      movedFocus.current = false;
    }
  }, [open]);

  // Escape closes; click-outside closes.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        close();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, close]);

  const handleTriggerClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      // Never let the click reach an enclosing row's onClick.
      event.stopPropagation();
      if (isDisabled) {
        return;
      }
      // A mouse click lands on a trigger it is already hovering, so in hover
      // mode the panel is open by then; the click keeps it open rather than
      // toggling it shut under the pointer.
      if (openRef.current && openedByHover.current) {
        return;
      }
      openedByHover.current = false;
      changeOpen(!openRef.current);
    },
    [isDisabled, changeOpen],
  );

  const handlePointerEnter = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!openOnHover || isDisabled || event.pointerType === 'touch') {
        return;
      }
      cancelPendingClose();
      if (!openRef.current) {
        openedByHover.current = true;
        changeOpen(true);
      }
    },
    [openOnHover, isDisabled, cancelPendingClose, changeOpen],
  );

  const handlePointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!openOnHover || !openRef.current || event.pointerType === 'touch') {
        return;
      }
      cancelPendingClose();
      closeTimer.current = setTimeout(close, HOVER_CLOSE_DELAY_MS);
    },
    [openOnHover, close, cancelPendingClose],
  );

  const handleSelect = useCallback(
    (item: MenuItem) => {
      close();
      item.onSelect();
    },
    [close],
  );

  // Keys pressed inside the open panel are the menu's: the ones it acts on do
  // not reach what is around it. (Escape pressed elsewhere is the document
  // listener's, above.)
  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button')];
    const at = buttons.findIndex((button) => button === document.activeElement);
    const targets: Record<string, number> = {
      ArrowDown: (at + 1) % buttons.length,
      ArrowUp: at <= 0 ? buttons.length - 1 : at - 1,
      Home: 0,
      End: buttons.length - 1,
    };
    if (event.key in targets) {
      event.preventDefault();
      event.stopPropagation();
      setByKeys(true);
      buttons[targets[event.key]]?.focus();
    }
  };

  // The pointer takes the mark over from the keys, and the focus with it, so
  // the keys go on from the item it is on. A panel opened by hovering has no
  // focus to move.
  const handleItemPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    setByKeys(false);
    if (panelRef.current?.contains(document.activeElement)) {
      event.currentTarget.focus({ preventScroll: true });
    }
  };

  return (
    <div
      ref={containerRef}
      className={cn('relative', className)}
      // The panel is a child of this wrapper, so the pointer moving from the
      // trigger onto the panel stays "inside" and only the gap between them
      // is covered by the close delay.
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={isDisabled}
        onClick={handleTriggerClick}
        className={cn(
          // The trigger's resting and disabled-hover text use `text-fg-subtle`
          // (slate-400 exact). The hover background uses `bg-surface-sunken`
          // (slate-200 exact). The hover text shifts to `text-fg`: slate-700
          // sat between fg-muted (slate-600) and fg (slate-900); fg matches
          // the interactive-content convention.
          'inline-flex h-6 w-6 items-center justify-center rounded-sm text-fg-subtle transition-colors',
          'hover:bg-surface-sunken hover:text-fg',
          'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-subtle',
          triggerClassName,
        )}
      >
        {icon ?? <KebabIcon size={16} />}
      </button>

      {open && (
        <div
          ref={panelRef}
          role="menu"
          aria-label={label}
          // The popover panel uses `bg-surface-elevated` (light = slate-50)
          // rather than `bg-surface` (light = white) to follow the Dialog
          // convention: a dropdown is by definition an elevated surface and
          // should read as raised over the page in every theme. The light
          // shift from white to slate-50 is imperceptible at the panel's
          // actual size.
          className="absolute right-0 top-full z-10 mt-1 min-w-32 overflow-hidden rounded-sm border border-border-default bg-surface-elevated py-1 shadow-md"
          style={panelStyle}
          onKeyDown={handlePanelKeyDown}
        >
          {items.map((item) => {
            const tone = ITEM_TONES[item.tone ?? 'default'];
            return (
              <button
                key={item.id ?? item.label}
                type="button"
                role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                aria-label={item.name}
                aria-checked={item.checked}
                title={item.checked === undefined ? undefined : item.label}
                onPointerMove={handleItemPointerMove}
                onClick={(event) => {
                  event.stopPropagation();
                  handleSelect(item);
                }}
                className={cn(
                  // `whitespace-nowrap` keeps each label on a single line; without
                  // it a label longer than the panel's `min-w-32` (e.g. `Copy
                  // session ID`) wrapped to a second line. The panel itself has no
                  // max width, so it now grows to fit the longest label naturally.
                  'block w-full whitespace-nowrap px-3 py-1.5 text-left text-secondary transition-colors',
                  // The background marks the focus; the outline shows only where
                  // the system replaces the colours (forced colours).
                  'focus-visible:outline-hidden',
                  tone.text,
                  tone.focus,
                  !byKeys && tone.hover,
                )}
              >
                {item.checked === undefined ? (
                  item.label
                ) : (
                  <span className="flex items-center gap-2">
                    {/* The others keep the mark's room, empty. */}
                    <CheckIcon size={16} className={item.checked ? undefined : 'invisible'} />
                    <span
                      className="flex min-w-0 items-center gap-1.5"
                      style={{ paddingLeft: (item.depth ?? 0) * INDENT }}
                    >
                      {item.icon}
                      <span className="min-w-0 truncate">{item.label}</span>
                    </span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
