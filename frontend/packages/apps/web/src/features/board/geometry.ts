/** Plain geometry shared by the board's layout modules. */

/** A width and a height, in pixels. */
export interface Size {
  width: number;
  height: number;
}

/** An absolute rectangle: its top-left corner and its size, in pixels. */
export interface Rect extends Size {
  x: number;
  y: number;
}

/** A point, in the same coordinates as {@link Rect}. */
export interface Point {
  x: number;
  y: number;
}
