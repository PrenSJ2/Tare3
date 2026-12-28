import { Android, iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/MemoryMapView";

/**
 * A vector drawing that is pinched and dragged natively (Core Graphics on iOS, Canvas on Android).
 * Nitro UI has no vector primitive and no pinch recognizer, so tare's memory map is drawn here.
 * The view knows nothing of memory: it draws the shapes it is given under one transform, which
 * its own gestures move, and reports the move so JavaScript can draw again at the new zoom.
 */
@iOS({ language: "swift", implementation: { className: "HybridMemoryMapView" } })
@Android({ language: "kotlin", implementation: { className: "HybridMemoryMapView" } })
export declare class MemoryMapView extends View {
  public constructor();
  /**
   * `{ w, h, items }`: the drawing's size in its own units, scaled to fit the view and centred,
   * and its shapes in those units, drawn in order. Colours are 0xRRGGBBAA numbers.
   * - circle `{ t: "c", x, y, r, f?, s?, w?, d? }`: fill, stroke, stroke width, dash `[on, off]`
   * - line `{ t: "l", x, y, x2, y2, s, w, d? }`
   * - rounded rect `{ t: "r", x, y, w2, h2, q, f?, s?, w? }`
   * - text `{ t: "t", x, y, v, z, b?, f, a?, m?, c? }`: text, size, medium weight, colour,
   *   anchor (0 start, 1 middle, 2 end), `m: 1` centres it on `y` instead of sitting on it, and
   *   `c` clips it this far from `x`
   */
  sceneJson: string;
  minZoom: number;
  maxZoom: number;
  /** Called with the view's size in points when it is first laid out and when it changes. */
  setOnResize(listener: ((width: number, height: number) => void) | undefined): void;
  /**
   * Called with the move (points from the view's middle, and the zoom) when a gesture ends, and
   * during a pinch each time the zoom has changed enough to change what is written.
   */
  setOnMove(listener: ((x: number, y: number, k: number) => void) | undefined): void;
  /** Called with a tap, in unzoomed points from the drawing's middle, and the zoom. */
  setOnTap(listener: ((x: number, y: number, k: number) => void) | undefined): void;
  /** Moves the drawing without a gesture; `(0, 0, 1)` is the whole drawing, centred. */
  moveTo(x: number, y: number, k: number): void;
}
