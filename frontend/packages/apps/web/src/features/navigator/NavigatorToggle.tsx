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
      <svg
        viewBox="0 0 19 28"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-7 w-[19px]"
        aria-hidden="true"
      >
        <path d={collapsed ? 'm7.5 10 4 4-4 4' : 'm11.5 10-4 4 4 4'} />
      </svg>
    </button>
  );
}
