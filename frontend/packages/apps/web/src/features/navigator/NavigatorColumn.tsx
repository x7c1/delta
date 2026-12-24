import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { cn } from '@delta/ui-kit';
import { useNavStore } from '../../store/navStore';
import { NavigatorPane, type NavigatorPaneProps } from './NavigatorPane';
import { NavigatorRail } from './NavigatorRail';

/** How long the pointer rests on the rail before the list floats out, ms. */
const OPEN_DELAY = 150;
/** How long the pointer may be away before the list goes again, ms. */
const CLOSE_DELAY = 250;

/**
 * The navigator's column: the session list, or, collapsed, the rail with the
 * list floating beside it while the pointer is on either. The floating list
 * covers the conversation rather than moving it.
 *
 * The rail's foot (see `RailFooter`) does not call the list out, and counts as
 * away from it: the list goes, and the foot shows in its place. React runs the
 * column's enter before the foot's and the foot's leave before the column's, so
 * the later of the two timers, which replaces the earlier, is the right one.
 *
 * The list stays mounted while hidden, so its scroll position and the
 * Ctrl+Tab session switch, which lives in it, are kept.
 */
export function NavigatorColumn(props: NavigatorPaneProps) {
  const collapsed = useNavStore((state) => state.navigatorCollapsed);
  const [floating, setFloating] = useState(false);
  const column = useRef<HTMLDivElement>(null);
  const wasCollapsed = useRef(collapsed);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Collapsing starts with the list away, though the pointer is on it.
  useEffect(() => {
    clearTimeout(timer.current);
    setFloating(false);
    if (wasCollapsed.current === collapsed) {
      return;
    }
    wasCollapsed.current = collapsed;
    // The pressed toggle is gone and another stands in its place: hand it the
    // focus, so that the keyboard too can undo the press.
    if (document.activeElement === document.body) {
      column.current?.querySelector<HTMLElement>('[data-navigator-toggle]')?.focus();
    }
  }, [collapsed]);
  const floatSoon = (next: boolean) => (event: PointerEvent) => {
    if (event.pointerType === 'touch') {
      return;
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFloating(next), next ? OPEN_DELAY : CLOSE_DELAY);
  };
  return (
    <div
      ref={column}
      data-testid="navigator-column"
      className={cn('relative shrink-0', collapsed ? 'z-40 w-12' : 'w-72')}
      onPointerEnter={collapsed ? floatSoon(true) : undefined}
      onPointerLeave={collapsed ? floatSoon(false) : undefined}
    >
      {collapsed && (
        <NavigatorRail
          sessions={props.sessions}
          listShown={floating}
          onFooterEnter={floatSoon(false)}
          onFooterLeave={floatSoon(true)}
        />
      )}
      <div
        data-testid="navigator-list"
        className={cn(
          collapsed ? 'absolute inset-y-0 left-12 w-72 shadow-xl' : 'h-full',
          collapsed && !floating && 'invisible',
        )}
      >
        <NavigatorPane {...props} />
      </div>
    </div>
  );
}
