import { describe, expect, it } from 'vitest';
import { navigatorOrder } from './navigatorOrder';
import { ids, listItem } from './navigatorOrder.testkit';

describe('navigatorOrder', () => {
  // The server's order: the open sessions in the order they were opened (a
  // launch in flight among them), then the closed ones by activity, a failed
  // launch among those.
  const sessions = [
    listItem('open-a', 'active', 1),
    listItem('starting', 'spawning', 3),
    listItem('open-b', 'active', 5),
    listItem('closed-c', 'ended', 2),
    listItem('failed', 'failed', 4),
    listItem('closed-d', 'ended', 6),
  ];

  it('keeps the server order, and counts its open sessions, when nothing is launched', () => {
    const order = navigatorOrder(sessions, []);
    expect(order.rows).toBe(sessions);
    expect(order.openCount).toBe(3);
  });

  it('keeps a failed launch among the open sessions, at the place its opening gives it', () => {
    const order = navigatorOrder(sessions, ['failed']);
    expect(ids(order.rows)).toEqual([
      'open-a',
      'starting',
      'failed',
      'open-b',
      'closed-c',
      'closed-d',
    ]);
    expect(order.openCount).toBe(4);
  });

  it('places a failed launch opened after every open session below them all', () => {
    const later = [...sessions.slice(0, 4), listItem('failed', 'failed', 9)];
    expect(ids(navigatorOrder(later, ['failed']).rows)).toEqual([
      'open-a',
      'starting',
      'open-b',
      'failed',
      'closed-c',
    ]);
  });

  it('leaves a launch in flight where the server lists it', () => {
    const order = navigatorOrder(sessions, ['starting']);
    expect(ids(order.rows)).toEqual(ids(sessions));
    expect(order.openCount).toBe(3);
  });

  it('skips a launch whose session is not loaded', () => {
    expect(navigatorOrder(sessions, ['elsewhere']).rows).toBe(sessions);
    expect(ids(navigatorOrder(sessions, ['elsewhere', 'failed']).rows)).toEqual(
      ['open-a', 'starting', 'failed', 'open-b', 'closed-c', 'closed-d'],
    );
  });

  it('leaves a tracked launch whose row is already active in the server order', () => {
    // A `session_registered` missed across a live-stream reconnect leaves the
    // spawn tracked, but the resync refetch lists its row as active.
    expect(navigatorOrder(sessions, ['open-a']).rows).toBe(sessions);
  });

  it('places a session the page walk listed twice only once', () => {
    const twice = [...sessions, listItem('failed', 'failed', 4)];
    expect(ids(navigatorOrder(twice, ['failed']).rows)).toEqual([
      'open-a',
      'starting',
      'failed',
      'open-b',
      'closed-c',
      'closed-d',
    ]);
  });

  it('breaks a tie between two openings by id', () => {
    const tied = [
      listItem('open-b', 'active', 1),
      listItem('closed', 'ended', 1),
      listItem('failed-a', 'failed', 1),
    ];
    expect(ids(navigatorOrder(tied, ['failed-a']).rows)).toEqual([
      'failed-a',
      'open-b',
      'closed',
    ]);
  });
});
