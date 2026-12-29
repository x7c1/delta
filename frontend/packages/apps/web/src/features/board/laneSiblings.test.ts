import { describe, expect, it } from 'vitest';
import type { BoardLane } from '@delta/wire-gen';
import { laneSiblings } from './laneSiblings';

const LANES: BoardLane[] = [
  { id: 'shop', label: 'Shop', group: 'store' },
  { id: 'road', label: 'Road', group: null },
  { id: 'depot', label: 'Depot', group: 'store' },
  { id: 'yard', label: 'Yard', group: null },
];

describe('laneSiblings', () => {
  it('finds the lanes in the same group, or in none, in order', () => {
    const ids = (id: string) => laneSiblings(LANES, id).map((lane) => lane.id);
    expect(ids('depot')).toEqual(['shop', 'depot']);
    expect(ids('road')).toEqual(['road', 'yard']);
    expect(ids('ghost')).toEqual([]);
  });
});
