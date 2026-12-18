import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DEFAULT_BOARD_WIDTH, useNavStore } from '../../store/navStore';
import { BoardResizeHandle } from './BoardResizeHandle';

afterEach(() => {
  useNavStore.setState({ boardWidth: DEFAULT_BOARD_WIDTH });
});

/** Render the handle inside a column whose right edge is at `right`. */
function renderInColumn(right: number): HTMLElement {
  render(
    <div data-testid="column">
      <BoardResizeHandle />
    </div>,
  );
  const column = screen.getByTestId('column');
  column.getBoundingClientRect = () =>
    ({ right, left: 0, top: 0, bottom: 0, width: right, height: 0 }) as DOMRect;
  const handle = screen.getByRole('separator', { name: 'Resize board' });
  // jsdom implements no pointer capture.
  handle.setPointerCapture = () => {};
  handle.releasePointerCapture = () => {};
  return handle;
}

describe('BoardResizeHandle', () => {
  it("sets the board width from the pointer's distance to the column's right edge", () => {
    // The column ends where the terminal column starts, well short of the
    // viewport's edge.
    const handle = renderInColumn(1200);

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 600 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 500 });
    expect(useNavStore.getState().boardWidth).toBe(700);

    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 1100 });
    // 100px asked for; the store clamps it to the board's minimum.
    expect(useNavStore.getState().boardWidth).toBe(320);

    fireEvent.pointerUp(handle, { pointerId: 1 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 400 });
    expect(useNavStore.getState().boardWidth).toBe(320);
    expect(document.body).not.toHaveClass('select-none');
  });

  it('ignores a button other than the primary one', () => {
    const handle = renderInColumn(1200);

    fireEvent.pointerDown(handle, { button: 2, pointerId: 1, clientX: 600 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 500 });
    expect(useNavStore.getState().boardWidth).toBe(DEFAULT_BOARD_WIDTH);
  });
});
