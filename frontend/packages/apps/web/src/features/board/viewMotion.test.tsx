import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { useViewMotion, type TrackMove } from './viewMotion';

afterEach(cleanup);

/** A drawing whose moves are counted, and the counter it hands out. */
function renderDrawing(): TrackMove {
  let track: TrackMove | null = null;
  function Drawing() {
    const element = useRef<HTMLDivElement>(null);
    track = useViewMotion(element);
    return <div ref={element} data-testid="drawing" />;
  }
  render(<Drawing />);
  return track!;
}

function deferred(): { promise: Promise<boolean>; resolve: (done: boolean) => void } {
  let resolve: (done: boolean) => void = () => {};
  const promise = new Promise<boolean>((settle) => (resolve = settle));
  return { promise, resolve };
}

const moving = () => screen.getByTestId('drawing').getAttribute('data-view-moving');

async function nextFrame(): Promise<void> {
  await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
}

describe('useViewMotion', () => {
  it('shows the view at rest before any move', () => {
    renderDrawing();
    expect(moving()).toBe('false');
  });

  it('shows the view moving from the move on, until the frame after it ends', async () => {
    const track = renderDrawing();
    const move = deferred();
    expect(track(move.promise)).toBe(move.promise);
    expect(moving()).toBe('true');

    move.resolve(true);
    await move.promise;
    // React Flow has applied the move, but React has not drawn it yet.
    expect(moving()).toBe('true');
    await waitFor(() => expect(moving()).toBe('false'));
  });

  it('shows the view moving until the last of moves that overlap has ended', async () => {
    const track = renderDrawing();
    const first = deferred();
    const second = deferred();
    void track(first.promise);
    void track(second.promise);

    // Cut short by the second, as React Flow settles it.
    first.resolve(false);
    await first.promise;
    await nextFrame();
    await nextFrame();
    expect(moving()).toBe('true');

    second.resolve(true);
    await waitFor(() => expect(moving()).toBe('false'));
  });

  it('counts a move that fails as ended', async () => {
    const track = renderDrawing();
    void track(Promise.reject(new Error('gone')));
    await waitFor(() => expect(moving()).toBe('false'));
  });
});
