import { describe, expect, it } from 'vitest';
import { stepZoom, wheelSteps, type Wheel } from './zoomSteps';

describe('stepZoom', () => {
  it('goes by 10 per cent, and by 5 below 50', () => {
    const zooms = (from: number, direction: 'in' | 'out', count: number) => {
      const all = [from];
      for (let i = 0; i < count; i += 1) {
        all.push(stepZoom(all[i], direction));
      }
      return all;
    };
    expect(zooms(0.4, 'in', 5)).toEqual([0.4, 0.45, 0.5, 0.6, 0.7, 0.8]);
    expect(zooms(0.7, 'out', 5)).toEqual([0.7, 0.6, 0.5, 0.45, 0.4, 0.35]);
    expect(zooms(1, 'in', 10).at(-1)).toBe(2);
    expect(zooms(2, 'out', 10).at(-1)).toBe(1);
  });

  it('goes to the next round zoom from one that is not', () => {
    expect(stepZoom(0.73, 'in')).toBe(0.8);
    expect(stepZoom(0.73, 'out')).toBe(0.7);
    expect(stepZoom(0.482, 'in')).toBe(0.5);
    expect(stepZoom(0.52, 'out')).toBe(0.5);
  });
});

describe('wheelSteps', () => {
  const wheel = (deltaY: number, timeStamp: number, more: Partial<Wheel> = {}): Wheel => ({
    deltaY,
    timeStamp,
    deltaMode: 0,
    ctrlKey: false,
    ...more,
  });

  it('takes a notch of a wheel as one step, however far it scrolls', () => {
    const step = wheelSteps();
    expect(step(wheel(-120, 0))).toBe('in');
    expect(step(wheel(-400, 10))).toBe('in');
    expect(step(wheel(53, 20))).toBe('out');
    expect(step(wheel(3, 30, { deltaMode: 1 }))).toBe('out');
  });

  it('adds up small events, until the scroll ends or turns round', () => {
    const step = wheelSteps();
    expect([0, 10, 20, 30].map((at) => step(wheel(-30, at)))).toEqual([null, null, null, 'in']);
    expect(step(wheel(-40, 40))).toBeNull();
    expect(step(wheel(-40, 50))).toBeNull();
    expect(step(wheel(40, 60))).toBeNull();
    expect(step(wheel(40, 70))).toBeNull();
    expect(step(wheel(40, 1000))).toBeNull();
    expect(step(wheel(40, 1010))).toBeNull();
    expect(step(wheel(40, 1020))).toBe('out');
  });

  it('counts a pinch, whose events are far smaller', () => {
    const step = wheelSteps();
    expect(step(wheel(-4, 0, { ctrlKey: true }))).toBeNull();
    expect(step(wheel(-4, 10, { ctrlKey: true }))).toBeNull();
    expect(step(wheel(-4, 20, { ctrlKey: true }))).toBe('in');
  });
});
