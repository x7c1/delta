import { describe, expect, it } from 'vitest';
import { nudge } from './BoardToolbar';

describe('nudge', () => {
  // A pane 400 px across; the margin from its edges is 12 px.
  it('leaves a span already within the pane', () => {
    expect(nudge(12, 388, 400)).toBe(0);
    expect(nudge(100, 200, 400)).toBe(0);
  });

  it('moves a span cut off at either edge just within it', () => {
    expect(nudge(-30, 70, 400)).toBe(42);
    expect(nudge(350, 450, 400)).toBe(-62);
  });

  it('brings a span longer than the pane to its start', () => {
    expect(nudge(-100, 500, 400)).toBe(112);
    expect(nudge(50, 450, 400)).toBe(-38);
  });
});
