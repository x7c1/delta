import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CrossIcon } from './icons';
import type { IconSize } from './Icon';

describe('Icon', () => {
  it.each<[IconSize, number]>([
    [12, 1.25],
    [16, 1.25],
    [20, 1.5],
    [30, 1.25],
  ])('draws a %ipx icon in a %spx line, whatever the glyph is scaled by', (size, line) => {
    const { container } = render(<CrossIcon size={size} className="text-danger" />);
    const svg = container.querySelector('svg[data-icon="cross"]') as SVGSVGElement;

    expect(svg.style.width).toBe(`${size / 16}rem`);
    expect(svg.style.height).toBe(`${size / 16}rem`);
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect((Number(svg.getAttribute('stroke-width')) * size) / 24).toBeCloseTo(line);
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveClass('text-danger');
  });
});
