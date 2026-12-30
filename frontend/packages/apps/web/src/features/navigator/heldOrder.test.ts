import { describe, expect, it } from 'vitest';
import { heldOrder } from './heldOrder';
import type { NavigatorOrder } from './navigatorOrder';
import { ids, listItem } from './navigatorOrder.testkit';

/** A live order of open sessions `open` followed by closed sessions `closed`. */
function live(open: string[], closed: string[] = []): NavigatorOrder {
  return {
    rows: [
      ...open.map((id) => listItem(id, 'active')),
      ...closed.map((id) => listItem(id, 'ended')),
    ],
    openCount: open.length,
  };
}

describe('heldOrder', () => {
  it('keeps the held order when the live order has moved', () => {
    const order = heldOrder(live(['a'], ['c', 'b']), {
      ids: ['a', 'b', 'c'],
      openCount: 1,
    });
    expect(ids(order.rows)).toEqual(['a', 'b', 'c']);
    expect(order.openCount).toBe(1);
  });

  it('shows the latest content of a held card', () => {
    const current = live(['b']);
    current.rows = [...current.rows, listItem('a', 'active', 1, 'renamed')];

    const ordered = heldOrder(current, { ids: ['a', 'b'], openCount: 2 });

    expect(ordered.rows[0]).toBe(current.rows[1]);
    expect(ordered.rows[0].session.title).toBe('renamed');
  });

  it('places a session opened since the hold below the held open ones, in the live order', () => {
    const order = heldOrder(live(['b', 'new-1', 'a', 'new-2'], ['c']), {
      ids: ['a', 'b', 'c'],
      openCount: 2,
    });
    expect(ids(order.rows)).toEqual(['a', 'b', 'new-1', 'new-2', 'c']);
    expect(order.openCount).toBe(4);
  });

  it('moves a held closed session that was resumed up below the held open ones', () => {
    const order = heldOrder(live(['a', 'b', 'd'], ['c']), {
      ids: ['a', 'b', 'c', 'd'],
      openCount: 2,
    });
    expect(ids(order.rows)).toEqual(['a', 'b', 'd', 'c']);
    expect(order.openCount).toBe(3);
  });

  it('keeps a held open session that closed where it was', () => {
    const order = heldOrder(live(['a', 'c'], ['b']), {
      ids: ['a', 'b', 'c'],
      openCount: 3,
    });
    expect(ids(order.rows)).toEqual(['a', 'b', 'c']);
  });

  it('puts a closed session listed since below every held one', () => {
    const order = heldOrder(live(['a'], ['new', 'b']), {
      ids: ['a', 'b'],
      openCount: 1,
    });
    expect(ids(order.rows)).toEqual(['a', 'b', 'new']);
  });

  it('drops a held session that is no longer listed', () => {
    const order = heldOrder(live(['c', 'a']), {
      ids: ['a', 'b', 'c'],
      openCount: 3,
    });
    expect(ids(order.rows)).toEqual(['a', 'c']);
    expect(order.openCount).toBe(2);
  });

  it('places a session the page walk listed twice once', () => {
    const twice = live(['a'], ['b', 'b']);
    expect(
      ids(heldOrder(twice, { ids: ['a', 'b'], openCount: 1 }).rows),
    ).toEqual(['a', 'b']);
  });
});
