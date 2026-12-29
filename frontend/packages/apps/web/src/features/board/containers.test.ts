import { describe, expect, it } from 'vitest';
import { groupsOutside, nestedGroups } from './containers';
import { groupedBoard } from './groupLayout.testkit';

/** Listed with inner groups before the ones around them. */
const { groups } = groupedBoard(['b/deep', 'a/b', 'a', 'z', 'a/c'], [], [], []);

describe('nestedGroups', () => {
  it('puts each group after the one it is in, siblings in the board’s order', () => {
    expect(nestedGroups(groups).map(({ group, depth }) => `${depth} ${group.id}`)).toEqual([
      '0 a',
      '1 b',
      '2 deep',
      '1 c',
      '0 z',
    ]);
  });
});

describe('groupsOutside', () => {
  it.each([
    ['a', ['z']],
    ['b', ['a', 'z', 'c']],
    ['deep', ['b', 'a', 'z', 'c']],
    ['z', ['deep', 'b', 'a', 'c']],
  ])('leaves out %s and what is inside it', (id, left) => {
    expect(groupsOutside(groups, id).map((group) => group.id)).toEqual(left);
  });
});
