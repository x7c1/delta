import { describe, expect, it } from 'vitest';
import { leftClearOf } from './buttonColumns';

const TOOLS = { x: 11, y: 11, width: 36, height: 110 };
const ZOOM = { x: 11, y: 440, width: 36, height: 147 };

describe('leftClearOf', () => {
  const left = (x: number, y: number) =>
    leftClearOf({ x, y, width: 100, height: 40 }, [TOOLS, ZOOM], 12);

  it('moves what a column covers to the right of it', () => {
    expect(left(12, 60)).toBe(59);
    expect(left(12, 500)).toBe(59);
  });

  it('moves what is closer to a column than the gap', () => {
    expect(left(50, 500)).toBe(59);
    expect(left(12, 395)).toBe(59);
  });

  it('leaves what is clear of both, between them or beside them', () => {
    expect(left(12, 250)).toBe(12);
    expect(left(59, 500)).toBe(59);
    expect(left(300, 60)).toBe(300);
  });

  it('takes a column without a size to cover nothing', () => {
    const undrawn = { x: 0, y: 0, width: 0, height: 0 };
    expect(leftClearOf({ x: 0, y: 0, width: 100, height: 40 }, [undrawn], 12)).toBe(0);
  });
});
