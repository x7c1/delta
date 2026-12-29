import type { Board, BoardGroup, BoardLane, BoardNode } from '@delta/wire-gen';
import { boxesOverlap, faults, isWithin, lanedBoard } from './laneLayout.testkit';
import { placeLabels } from './edgeLabels';
import type { BoardLayout, BoardSizes, Rect } from './layout';

/** Boards with groups to lay out, and what must hold of every layout of one. */

/**
 * A board of `groups` and `lanes`, each as `group/id`, or `id` for one in no
 * group, and named by its id; `nodes` as `container/id`, in the lane of that
 * id or else the group, or `id`; and `edges` as `lanedBoard` takes them.
 */
export function groupedBoard(
  groups: string[],
  lanes: string[],
  nodes: string[],
  edges: string[],
): Board {
  const inGroup = (spec: string): BoardGroup & BoardLane => {
    const [id, group = null] = spec.split('/').reverse();
    return { id, label: id, group };
  };
  const board = lanedBoard([], nodes, edges);
  const laneIds = new Set(lanes.map((spec) => inGroup(spec).id));
  return {
    ...board,
    groups: groups.map(inGroup),
    lanes: lanes.map(inGroup),
    nodes: board.nodes.map((node): BoardNode =>
      node.lane === null || laneIds.has(node.lane)
        ? node
        : { ...node, lane: null, group: node.lane },
    ),
  };
}

/** Two subnets in a VPC, with an edge from the lower one back to the upper. */
export const INFRASTRUCTURE = groupedBoard(
  ['vpc', 'vpc/public', 'vpc/private'],
  [],
  ['user', 'cdn', 'public/alb', 'private/app', 'private/db', 'private/cache', 's3', 'public/nat'],
  [
    'user>cdn:HTTPS', 'cdn>s3:static files', 'cdn>alb:/api/*', 'alb>app', 'app>db:SQL',
    'app>cache:cache', 'app>nat:outbound',
  ],
);

/** The modules of an app, in groups two deep. */
export const MODULES = groupedBoard(
  ['frontend', 'backend', 'backend/domain', 'backend/infrastructure'],
  [],
  [
    'frontend/web', 'frontend/ui', 'frontend/client', 'backend/api', 'domain/order',
    'domain/stock', 'domain/payment', 'infrastructure/store', 'infrastructure/mailer', 'wire',
  ],
  [
    'web>ui', 'web>client', 'client>wire', 'client>api:HTTP', 'api>wire', 'api>order',
    'api>stock', 'order>stock', 'order>payment', 'order>store', 'stock>store', 'payment>mailer',
  ],
);

/** A group that holds lanes, beside an empty group, one of the lanes empty too. */
export const LANES_IN_GROUP = groupedBoard(
  ['vpc', 'vpc/public', 'vpc/private', 'vpc/data', 'vpc/batch'],
  ['private/api', 'private/worker', 'private/audit'],
  [
    'internet', 'public/alb', 'public/nat', 'api/accept', 'api/reply', 'worker/charge',
    'worker/ship', 'api/notify', 'data/rds', 'data/redis', 'sqs',
  ],
  [
    'internet>alb:HTTPS', 'alb>accept:HTTP', 'accept>reply', 'accept>charge:order',
    'charge>notify:paid', 'charge>ship', 'charge>nat:outbound', 'nat>internet',
    'notify>rds:writes', 'accept>redis:cache', 'ship>sqs:enqueue',
  ],
);

/** Two groups that each hold lanes, with edges both ways between them. */
export const TWO_GRIDS = groupedBoard(
  ['shop', 'depot'],
  ['shop/clerk', 'shop/till', 'depot/picker', 'depot/driver'],
  [
    'customer', 'clerk/take', 'till/pay', 'clerk/request', 'clerk/close', 'picker/pick',
    'picker/pack', 'driver/deliver', 'depot/stock',
  ],
  [
    'customer>take:orders', 'take>pay', 'pay>request', 'request>pick:slip', 'pick>pack',
    'pack>deliver', 'pick>stock:reserve', 'deliver>close:done',
  ],
);

/** Lanes in no group, beside a group. */
export const LANES_BESIDE_GROUP = groupedBoard(
  ['aws'],
  ['customer', 'staff'],
  ['customer/order', 'staff/check', 'staff/send', 'customer/get', 'aws/web', 'aws/db'],
  ['order>check', 'check>send', 'send>get', 'check>web:records', 'web>db'],
);

/**
 * What is wrong with a layout of a board with groups, in words: what `faults`
 * finds, and each node, lane and group that is not within what it is in, or is
 * on a group it is not in, and each label that covers a group's name.
 */
export function groupFaults(board: Board, sizes: BoardSizes, placed: BoardLayout): string[] {
  const found = faults(board, sizes, placed);
  const groupOf = new Map(board.groups.map((group) => [group.id, group.group]));
  const laneOf = new Map(board.lanes.map((lane) => [lane.id, lane]));
  const items = [
    ...board.nodes.map((node) => ({
      name: `node ${node.id}`,
      rect: placed.nodes.get(node.id) as Rect,
      group: node.lane === null ? node.group : (laneOf.get(node.lane)?.group ?? null),
      itself: null,
    })),
    ...board.lanes.map((lane) => ({
      name: `lane ${lane.id}`,
      rect: placed.lanes.get(lane.id) as Rect,
      group: lane.group,
      itself: null,
    })),
    ...board.groups.map((group) => ({
      name: `group ${group.id}`,
      rect: placed.groups.get(group.id)?.frame as Rect,
      group: group.group,
      itself: group.id,
    })),
  ];
  /** Whether `group` is `outer`, or in it at any depth. */
  const isIn = (group: string | null, outer: string): boolean => {
    for (let at = group; at !== null; at = groupOf.get(at) ?? null) {
      if (at === outer) {
        return true;
      }
    }
    return false;
  };
  for (const [id, { frame, name }] of placed.groups) {
    if (!isWithin(name, frame)) {
      found.push(`the name of ${id} is not within its frame`);
    }
    for (const { name: item, rect, group, itself } of items) {
      if (itself === id) {
        continue;
      }
      if (isIn(group, id)) {
        if (!isWithin(rect, frame) || boxesOverlap(rect, name)) {
          found.push(`${item} is not within ${id}, under its name`);
        }
      } else if (boxesOverlap(rect, frame) && (itself === null || !isIn(id, itself))) {
        found.push(`${item} is on group ${id}`);
      }
    }
  }
  for (const [edge, label] of placeLabels(placed.edges, sizes.edgeLabels, placed)) {
    for (const [id, { name }] of placed.groups) {
      if (boxesOverlap(label, name)) {
        found.push(`the label of ${edge} covers the name of ${id}`);
      }
    }
  }
  return found;
}

/** The edges whose route crosses the name of a group, as `edge × group`. */
export function crossedNames(placed: BoardLayout): string[] {
  return [...placed.edges].flatMap(([edge, points]) =>
    [...placed.groups].flatMap(([id, { name }]) =>
      points.slice(1).some((to, index) => {
        const from = points[index];
        return boxesOverlap(name, {
          x: Math.min(from.x, to.x) - 1,
          y: Math.min(from.y, to.y) - 1,
          width: Math.abs(from.x - to.x) + 2,
          height: Math.abs(from.y - to.y) + 2,
        });
      })
        ? [`${edge} × ${id}`]
        : [],
    ),
  );
}
