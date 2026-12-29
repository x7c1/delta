import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board } from '@delta/wire-gen';
import { groupedBoard } from './groupLayout.testkit';
import { lanedBoard } from './laneLayout.testkit';
import { REMOVAL_MS, Removals } from './removals';

describe('Removals on a board with lanes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a removed node in its lane while it is shown', () => {
    const onExpire = vi.fn();
    const removals = new Removals(onExpire);
    const before = lanedBoard(['one'], ['one/a', 'one/b'], ['a>b']);
    removals.take(before, null);

    const { board, removing } = removals.take(lanedBoard(['one'], ['one/a'], []), before);

    expect(board.nodes).toEqual(before.nodes);
    expect([...removing.nodes]).toEqual(['b']);
    vi.advanceTimersByTime(REMOVAL_MS);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('drops a removed lane at once, from the removed nodes that were in it too', () => {
    const removals = new Removals(() => {});
    const before = lanedBoard(['one', 'two'], ['one/a', 'two/b', 'two/c'], []);
    removals.take(before, null);

    const { board } = removals.take(lanedBoard(['one'], ['one/a', 'c'], []), before);

    expect(board.lanes.map((lane) => lane.id)).toEqual(['one']);
    expect(board.nodes.map(({ id, lane }) => [id, lane])).toEqual([
      ['a', 'one'],
      ['b', null],
      ['c', null],
    ]);
    removals.dispose();
  });
});

describe('Removals on a board with groups', () => {
  it('keeps removed nodes in the innermost group left around them', () => {
    const removals = new Removals(() => {});
    const before = groupedBoard(
      ['outer', 'outer/inner', 'inner/core', 'gone'],
      ['inner/lane'],
      ['outer/a', 'core/b', 'lane/c', 'gone/d', 'inner/e'],
      [],
    );
    removals.take(before, null);
    const placesOf = (board: Board) => board.nodes.map(({ id, lane, group }) => [id, lane, group]);

    // `core`, `lane` and `gone` go with the nodes in them.
    const next = groupedBoard(['outer', 'outer/inner'], [], ['outer/a'], []);
    const first = removals.take(next, before);

    expect(first.board.groups).toEqual(next.groups);
    expect(placesOf(first.board)).toEqual([
      ['a', null, 'outer'],
      ['b', null, 'inner'],
      ['c', null, 'inner'],
      ['d', null, null],
      ['e', null, 'inner'],
    ]);

    // Then `inner` goes too, while they are still shown.
    const second = removals.take(groupedBoard(['outer'], [], ['outer/a'], []), first.board);

    expect(placesOf(second.board)).toEqual([
      ['a', null, 'outer'],
      ['b', null, 'outer'],
      ['c', null, 'outer'],
      ['d', null, null],
      ['e', null, 'outer'],
    ]);
    removals.dispose();
  });
});
