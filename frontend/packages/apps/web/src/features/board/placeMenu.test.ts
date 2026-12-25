import { describe, expect, it } from 'vitest';
import { placeMenu } from './placeMenu';

describe('placeMenu', () => {
  // Away from the page's corner, so that mixing up page and pane coordinates shows.
  const pane = { x: 100, y: 50, width: 400, height: 600 };
  const size = { width: 120, height: 150 };
  const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

  it('opens away from what it acts on when there is room', () => {
    // The toolbar over the node: up. Under it: down.
    expect(placeMenu(size, at(200, 300, 28, 28), at(180, 340, 100, 40), pane)).toMatchObject({
      left: 0,
      top: -154,
    });
    expect(placeMenu(size, at(200, 300, 28, 28), at(180, 250, 100, 40), pane)).toMatchObject({
      left: 0,
      top: 32,
    });
  });

  it('opens past what it acts on when only that side has room', () => {
    const place = placeMenu(size, at(200, 90, 28, 28), at(180, 130, 100, 40), pane);
    expect(90 + place.top).toBe(174);
  });

  it('takes the side with more room, no higher than it, when neither has enough', () => {
    const tall = { width: 120, height: 900 };
    const place = placeMenu(tall, at(200, 200, 28, 28), at(180, 240, 100, 40), pane);
    expect(200 + place.top).toBe(284);
    expect(place.maxHeight).toBe(360);
  });

  it('keeps within the pane’s sides', () => {
    const subject = at(400, 340, 80, 40);
    expect(placeMenu(size, at(460, 300, 28, 28), subject, pane).left).toBe(-86);
    const wide = placeMenu({ width: 700, height: 150 }, at(460, 300, 28, 28), subject, pane);
    expect(wide).toMatchObject({ left: -354, maxWidth: 388 });
  });
});
