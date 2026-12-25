import { Icon } from '@delta/ui-kit';
import { useNavStore } from '../../store/navStore';

/**
 * Collapses the session list to its rail, or keeps it open again. It is drawn
 * at the same place on the screen in both, so that the pointer need not move
 * to undo a press. The button itself is the picture: a window, as high as the
 * New session button beside it and framed alike, with its left column marked
 * and an arrow the way the column's edge goes.
 */
export function NavigatorToggle() {
  const collapsed = useNavStore((state) => state.navigatorCollapsed);
  const setCollapsed = useNavStore((state) => state.setNavigatorCollapsed);
  const label = collapsed ? 'Keep the session list open' : 'Collapse the session list';
  return (
    <button
      type="button"
      data-navigator-toggle
      aria-label={label}
      title={label}
      onClick={() => setCollapsed(!collapsed)}
      // No height of its own: the inside is as high as the New session button's,
      // and the border adds to both alike, also where a scaled display makes a
      // border thinner than a pixel.
      className="flex shrink-0 rounded-sm border border-border-strong text-fg transition-colors hover:bg-surface-elevated-hover"
    >
      <span aria-hidden className="h-7 w-[11px] border-r border-border-strong" />
      <span className="flex h-7 w-[19px] items-center justify-center">
        <Icon size={16} name={collapsed ? 'open-list' : 'collapse-list'}>
          <path d={collapsed ? 'm9 6 6 6-6 6' : 'm15 6-6 6 6 6'} />
        </Icon>
      </span>
    </button>
  );
}
