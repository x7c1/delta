import { useCallback, type CSSProperties, type ReactNode } from 'react';
import { useViewportStore } from '@xyflow/react';
import type { BoardGroup, BoardLane } from '@delta/wire-gen';
import { Menu, type MenuItem } from '@delta/ui-kit';
import { GroupIcon, LanesIcon } from './BoardIcons';
import { groupsOutside, nestedGroups, sameContainer, type Container } from './containers';
import type { Rect } from './geometry';
import { KIND_NAMES } from './items';
import { BOARD_TOP_ROOM } from './fitView';
import { placeMenu } from './placeMenu';

/** The id of the item for no container, kept apart from the others' by its NUL. */
const NONE_ID = '\u0000none';

/** The size of the glyphs in a menu's items. */
const ITEM_ICON_SIZE = 16;

/**
 * A button of a selected item's toolbar that opens a menu of the lanes and
 * groups the item can be in, with the one it is in checked. The panel keeps
 * within the pane and off the item (see `placeMenu`). Keys pressed in it never
 * act on the board. Rendered inside React Flow.
 */
function ContainerMenu({
  subject,
  label,
  icon,
  items,
}: {
  /** The rectangle of what the menu acts on, in flow coordinates. */
  subject: Rect;
  /** The accessible name and tooltip of the button. */
  label: string;
  icon: ReactNode;
  items: MenuItem[];
}) {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const placePanel = useCallback(
    (panel: HTMLElement, trigger: HTMLElement): CSSProperties => {
      const pane = trigger.closest('.react-flow')?.getBoundingClientRect() ?? new DOMRect();
      const drawn = {
        x: pane.x + subject.x * zoom + x,
        y: pane.y + subject.y * zoom + y,
        width: subject.width * zoom,
        height: subject.height * zoom,
      };
      // Its height with nothing scrolled away, the border's two pixels included.
      const size = { width: panel.offsetWidth, height: panel.scrollHeight + 2 };
      // Under the row at the pane's top, which would cover it.
      const open = {
        x: pane.x,
        y: pane.y + BOARD_TOP_ROOM,
        width: pane.width,
        height: pane.height - BOARD_TOP_ROOM,
      };
      const place = placeMenu(size, trigger.getBoundingClientRect(), drawn, open);
      return { ...place, right: 'auto', margin: 0, overflowY: 'auto' };
    },
    [subject, x, y, zoom],
  );
  return (
    <div
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('[role="menu"]') !== null) {
          event.stopPropagation();
        }
      }}
    >
      <Menu
        label={label}
        title={label}
        icon={icon}
        className="flex"
        triggerClassName="h-7 w-7 text-fg hover:bg-surface-elevated-hover"
        placePanel={placePanel}
        items={items}
      />
    </div>
  );
}

/**
 * The menu of what the selected node can be in: the board's `groups` in the
 * shape they nest, each followed by its `lanes`; the lanes in no group; and
 * neither. Nothing on a board with neither lanes nor groups. On a board with
 * groups, each item has a glyph, and a name for assistive technology, that say
 * whether it is a lane or a group; the name also says which group it is in.
 */
export function NodeContainerMenu({
  subject,
  lanes,
  groups,
  current,
  onChoose,
}: {
  /** The node's rectangle, in flow coordinates. */
  subject: Rect;
  /** The board's lanes, in order. */
  lanes: readonly BoardLane[];
  groups: readonly BoardGroup[];
  /** What the node is in, or `null` when it is in neither. */
  current: Container | null;
  onChoose: (container: Container | null) => void;
}) {
  if (lanes.length === 0 && groups.length === 0) {
    return null;
  }
  const kinds = groups.length === 0 ? 'lane' : lanes.length === 0 ? 'group' : 'lane or group';
  const item = (container: Container | null, label: string): MenuItem => ({
    id: container === null ? NONE_ID : `${container.kind}:${container.id}`,
    label,
    checked: sameContainer(current, container),
    onSelect: () => onChoose(container),
  });
  const labels = new Map(groups.map((group) => [group.id, group.label]));
  const laneItem = (lane: BoardLane, depth: number): MenuItem => ({
    ...item({ kind: 'lane', id: lane.id }, lane.label),
    ...(groups.length === 0 ? {} : nestedLook('lane', lane, labels, depth)),
  });
  const lanesIn = (group: string | null, depth: number) =>
    lanes.filter((lane) => lane.group === group).map((lane) => laneItem(lane, depth));
  return (
    <ContainerMenu
      subject={subject}
      label={kinds.charAt(0).toUpperCase() + kinds.slice(1)}
      icon={groups.length === 0 ? <LanesIcon size={20} /> : <GroupIcon size={20} />}
      items={[
        ...nestedGroups(groups).flatMap(({ group, depth }) => [
          {
            ...item({ kind: 'group', id: group.id }, group.label),
            ...nestedLook('group', group, labels, depth),
          },
          ...lanesIn(group.id, depth + 1),
        ]),
        ...lanesIn(null, 0),
        item(null, `No ${kinds}`),
      ]}
    />
  );
}

/**
 * The menu of the groups the selected lane or group (`item`) can be in, in the
 * shape they nest, and "No group". A group is offered neither itself nor those
 * inside it. Nothing when there is no group to offer.
 */
export function GroupMenu({
  subject,
  item,
  groups,
  current,
  onChoose,
}: {
  /** The rectangle of the item's name, in flow coordinates. */
  subject: Rect;
  item: Container;
  /** The board's groups. */
  groups: readonly BoardGroup[];
  /** The id of the group the item is in, or `null` when it is in none. */
  current: string | null;
  onChoose: (group: string | null) => void;
}) {
  const offered = item.kind === 'group' ? groupsOutside(groups, item.id) : groups;
  if (offered.length === 0) {
    return null;
  }
  const labels = new Map(offered.map((group) => [group.id, group.label]));
  return (
    <ContainerMenu
      subject={subject}
      label="Group"
      icon={<GroupIcon size={20} />}
      items={[
        ...nestedGroups(offered).map(({ group, depth }) => ({
          id: group.id,
          label: group.label,
          checked: current === group.id,
          onSelect: () => onChoose(group.id),
          ...nestedLook('group', group, labels, depth),
        })),
        {
          id: NONE_ID,
          label: 'No group',
          checked: current === null,
          onSelect: () => onChoose(null),
        },
      ]}
    />
  );
}

/**
 * How the item for a lane or a group is shown among nested ones: indented by
 * `depth`, with the glyph of its `kind`, and named for assistive technology with
 * its kind and the group it is in, whose label `labels` gives.
 */
function nestedLook(
  kind: Container['kind'],
  { label, group }: BoardLane | BoardGroup,
  labels: ReadonlyMap<string, string>,
  depth: number,
): Pick<MenuItem, 'name' | 'icon' | 'depth'> {
  const outer = group === null ? undefined : labels.get(group);
  const Glyph = kind === 'lane' ? LanesIcon : GroupIcon;
  return {
    name: `${KIND_NAMES[kind]} ${label}${outer === undefined ? '' : ` in ${outer}`}`,
    icon: <Glyph size={ITEM_ICON_SIZE} className="text-fg-muted" />,
    depth,
  };
}
