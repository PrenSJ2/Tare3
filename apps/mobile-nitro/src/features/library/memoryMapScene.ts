import type { TareMemoryRecency } from "@t3tools/client-runtime/state/tare-memory-activity";
import {
  tareMemoryMapDetailShown,
  tareMemoryMapDotScale,
  tareMemoryMapInView,
  tareMemoryMapSummaryLine,
  type TareMemoryMap,
  type TareMemoryMapDetail,
  type TareMemoryMapEdge,
  type TareMemoryMapMark,
  type TareMemoryMapNode,
} from "@t3tools/client-runtime/state/tare-memory-map";
import { processColor } from "nitro-ui-renderer";

import type { Theme } from "../../ui/theme.ts";

/** On screen, whatever the zoom: a hub's name big enough to read. */
const HUB_LABEL_PX = 12;
const CARD_WIDTH = 240;
const CARD_HEIGHT = 58;
const CARD_INSET = 8;
const RING_WIDTH: Record<TareMemoryRecency, number> = { now: 1.75, recent: 1 };
const RING_OPACITY: Record<TareMemoryRecency, number> = { now: 1, recent: 0.35 };
const writeDash = (scale: number) => [2.5 * scale, 2 * scale];

/** A shape of `Modules/T3UIKit/src/MemoryMapView.nitro.ts`'s scene. */
type Shape =
  | {
      readonly t: "c";
      readonly x: number;
      readonly y: number;
      readonly r: number;
      readonly f?: number;
      readonly s?: number;
      readonly w?: number;
      readonly d?: ReadonlyArray<number>;
    }
  | {
      readonly t: "l";
      readonly x: number;
      readonly y: number;
      readonly x2: number;
      readonly y2: number;
      readonly s: number;
      readonly w: number;
      readonly d?: ReadonlyArray<number>;
    }
  | {
      readonly t: "r";
      readonly x: number;
      readonly y: number;
      readonly w2: number;
      readonly h2: number;
      readonly q: number;
      readonly f?: number;
      readonly s?: number;
      readonly w?: number;
    }
  | {
      readonly t: "t";
      readonly x: number;
      readonly y: number;
      readonly v: string;
      readonly z: number;
      readonly b?: 1;
      readonly f: number;
      readonly a?: 1 | 2;
      readonly m?: 1;
      readonly c?: number;
    };

/** A theme colour at an opacity, as the 0xRRGGBBAA number the native view takes. */
function ink(color: string, opacity = 1): number {
  const rgba = processColor(color);
  const alpha = Math.round((rgba & 0xff) * opacity);
  return ((rgba & 0xffffff00) | alpha) >>> 0;
}

/** The theme's colours for what is drawn rather than styled. */
export function memoryMapPalette(theme: Theme) {
  const mark: Record<TareMemoryMapMark, number> = {
    active: ink(theme.done),
    "needs-a-look": ink(theme.working),
    due: ink(theme.warningForeground),
    archived: ink(theme.muted, 0.4),
  };
  const edge: Record<TareMemoryMapEdge["kind"], number> = {
    link: ink(theme.foreground, 0.45),
    replaced: ink(theme.warningForeground, 0.7),
    suggested: ink(theme.working, 0.7),
    "also-in": ink(theme.muted, 0.35),
  };
  return {
    mark,
    edge,
    foreground: ink(theme.foreground),
    ring: (recency: TareMemoryRecency) => ink(theme.foreground, RING_OPACITY[recency]),
    muted: ink(theme.muted),
    faint: ink(theme.muted, 0.8),
    border: ink(theme.border),
    hub: ink(theme.screen, 0.6),
    card: ink(theme.card),
  };
}

export type MemoryMapPalette = ReturnType<typeof memoryMapPalette>;

const scene = (width: number, height: number, items: ReadonlyArray<Shape>) =>
  JSON.stringify({ w: width, h: height, items });

/** How far the drawing is moved, in screen points from the canvas's middle, and its zoom. */
export interface MemoryMapMoved {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/**
 * The map as the shapes the native view draws, sized for the zoom it was last drawn at: the view
 * scales them with its own transform until the next drawing. The geometry is apps/mobile's
 * `LibraryMapRouteScreen`, which draws the same picture in SVG.
 */
export function memoryMapScene(input: {
  readonly map: TareMemoryMap;
  /** The drawing's own units to a screen point, from `tareMemoryMapFit`. */
  readonly fit: number;
  readonly moved: MemoryMapMoved;
  readonly detail: TareMemoryMapDetail;
  readonly selectedKey: string | null;
  /** Whether the map is the one drawn around the selected entry. */
  readonly ringed: boolean;
  readonly palette: MemoryMapPalette;
  readonly everywhere: string;
  readonly useLine: (node: TareMemoryMapNode) => string;
}): string {
  const { map, fit, palette, ringed } = input;
  const k = input.moved.k;
  const midX = map.width / 2;
  const midY = map.height / 2;
  // The same move in the drawing's own units, about its top left as it is drawn.
  const view = {
    k,
    x: midX * (1 - k) + input.moved.x * fit,
    y: midY * (1 - k) + input.moved.y * fit,
    detail: input.detail,
  };
  /** A screen point in the units drawn inside the zoomed drawing. */
  const px = fit / k;
  /** What grows a little with the zoom: hub names and the lines between entries. */
  const soft = fit / k ** 0.8;
  const detail = tareMemoryMapDetailShown(map, view.detail);
  const at = new Map<string, { readonly x: number; readonly y: number }>([
    ...map.hubs.map((hub) => [hub.key, hub] as const),
    ...map.nodes.map((node) => [node.key, node] as const),
  ]);
  const items: Shape[] = [];

  for (const hub of map.hubs) {
    items.push(
      { t: "c", x: hub.x, y: hub.y, r: hub.r, f: palette.hub, s: palette.border, w: px },
      {
        t: "t",
        x: hub.x,
        y: hub.y - hub.r - 6 * soft,
        v: hub.kind === "everywhere" ? input.everywhere : hub.label,
        z: HUB_LABEL_PX * soft,
        b: 1,
        f: hub.kind === "tool" ? palette.muted : palette.foreground,
        a: 1,
      },
    );
  }

  for (const edge of map.edges) {
    const from = at.get(edge.from);
    const to = at.get(edge.to);
    if (!from || !to) continue;
    items.push({
      t: "l",
      x: from.x,
      y: from.y,
      x2: to.x,
      y2: to.y,
      s: palette.edge[edge.kind],
      w: (edge.kind === "also-in" ? 0.75 : 1.5) * soft,
      ...(edge.kind === "suggested"
        ? { d: [4 * fit, 4 * fit] }
        : edge.kind === "also-in"
          ? { d: [fit, 4 * fit] }
          : {}),
    });
  }

  for (const node of map.nodes) {
    const chosen = node.key === input.selectedKey;
    const shrink = tareMemoryMapDotScale(node.r, k, px);
    const r = node.r * shrink;
    const read = node.activity?.read ?? null;
    const saved = node.activity?.written ?? null;
    if (read) {
      items.push({
        t: "c",
        x: node.x,
        y: node.y,
        r: r + 2.5 * shrink,
        s: palette.ring(read),
        w: RING_WIDTH[read] * shrink,
      });
    }
    if (saved) {
      items.push({
        t: "c",
        x: node.x,
        y: node.y,
        r: r + (read ? 5 : 2.5) * shrink,
        s: palette.ring(saved),
        w: RING_WIDTH[saved] * shrink,
        d: writeDash(shrink),
      });
    }
    items.push({
      t: "c",
      x: node.x,
      y: node.y,
      r,
      f: palette.mark[node.mark],
      ...(chosen ? { s: palette.foreground, w: 2.5 * px } : {}),
    });
    // What is written is only drawn for what is on screen.
    const written =
      chosen || (detail >= 1 && (detail === 1 || tareMemoryMapInView(map, view, node)));
    if (!written) continue;
    if (detail === 3) {
      const left = node.x + r + 4 * px;
      const top = node.y - (CARD_HEIGHT / 2) * px;
      const text = {
        t: "t",
        x: left + CARD_INSET * px,
        c: (CARD_WIDTH - CARD_INSET) * px,
      } as const;
      items.push(
        {
          t: "r",
          x: left,
          y: top,
          w2: CARD_WIDTH * px,
          h2: CARD_HEIGHT * px,
          q: 6 * px,
          f: palette.card,
          s: chosen ? palette.foreground : palette.border,
          w: px,
        },
        { ...text, y: top + 18 * px, v: node.name, z: 12 * px, b: 1, f: palette.foreground },
        {
          ...text,
          y: top + 34 * px,
          v: tareMemoryMapSummaryLine(node),
          z: 11 * px,
          f: palette.muted,
        },
        { ...text, y: top + 49 * px, v: input.useLine(node), z: 11 * px, f: palette.faint },
      );
      continue;
    }
    // Around one entry, names are written away from the middle so they do not cross it.
    const above = ringed && chosen;
    const leftward = ringed && !chosen && node.x < map.width / 2 - 1;
    const textX = above ? node.x : leftward ? node.x - r - 3 * px : node.x + r + 3 * px;
    const textY = above ? node.y - r - (detail === 2 ? 20 : 6) * px : node.y;
    const anchor = above ? { a: 1 as const } : leftward ? { a: 2 as const } : {};
    items.push({
      t: "t",
      x: textX,
      y: textY,
      v: detail === 2 ? node.name : node.label,
      z: (chosen ? 13 : 12) * px,
      ...(chosen ? { b: 1 as const } : {}),
      f: chosen ? palette.foreground : palette.muted,
      ...anchor,
      ...(above || detail === 2 ? {} : { m: 1 as const }),
    });
    if (detail === 2) {
      items.push({
        t: "t",
        x: textX,
        y: textY + 14 * px,
        v: tareMemoryMapSummaryLine(node),
        z: 11 * px,
        f: palette.faint,
        ...anchor,
      });
    }
  }
  return scene(map.width, map.height, items);
}

/** The legend's swatches, each a small drawing of its own. */
export const memoryMapLegend = {
  dot: (palette: MemoryMapPalette, mark: TareMemoryMapMark) =>
    scene(10, 10, [{ t: "c", x: 5, y: 5, r: 5, f: palette.mark[mark] }]),
  line: (palette: MemoryMapPalette, kind: TareMemoryMapEdge["kind"]) =>
    scene(18, 6, [
      {
        t: "l",
        x: 0,
        y: 3,
        x2: 18,
        y2: 3,
        s: palette.edge[kind],
        w: 1.5,
        ...(kind === "suggested" ? { d: [3, 3] } : {}),
      },
    ]),
  ring: (palette: MemoryMapPalette, written: boolean) =>
    scene(12, 12, [
      {
        t: "c",
        x: 6,
        y: 6,
        r: 4.75,
        s: palette.foreground,
        w: 1.5,
        ...(written ? { d: writeDash(1) } : {}),
      },
    ]),
};
