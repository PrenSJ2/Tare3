import type { TareProjectTitles } from "@t3tools/contracts/tareLibrary";

import { tareMemoryRowState, tareProjectLabel, type TareMemoryRow } from "./tareLibrary.ts";
import type { TareMemoryMark } from "./tareMemoryActivity.ts";

/** What a node's colour says; the list's states, folded to the four a legend can hold. */
export type TareMemoryMapMark = "active" | "needs-a-look" | "due" | "archived";

export interface TareMemoryMapHub {
  readonly key: string;
  readonly kind: "project" | "tool" | "everywhere";
  /** The project or tool; empty for what holds everywhere. */
  readonly name: string;
  /** The name as it is written over the hub: readable, and cut to what its place has room for. */
  readonly label: string;
  readonly count: number;
  readonly x: number;
  readonly y: number;
  /** The circle its members sit inside. */
  readonly r: number;
}

export interface TareMemoryMapNode {
  /** The row's key, so choosing a node chooses the row. */
  readonly key: string;
  readonly label: string;
  /** The whole name, for when there is room to show it. */
  readonly name: string;
  readonly summary: string;
  /** Times it was put in front of an agent. */
  readonly used: number;
  /** Entries it links to or that link to it. */
  readonly links: number;
  readonly mark: TareMemoryMapMark;
  /** Whether a conversation read it or it was written lately; null when neither. */
  readonly activity: TareMemoryMark | null;
  /** The hub it is drawn around. */
  readonly hub: string;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

export interface TareMemoryMapEdge {
  readonly key: string;
  /** `also-in` runs from a node to a second hub it applies to; the rest join two nodes. */
  readonly kind: "link" | "replaced" | "suggested" | "also-in";
  readonly from: string;
  readonly to: string;
  /** The proposal row a suggested link opens. */
  readonly row?: string;
}

export interface TareMemoryMap {
  readonly width: number;
  readonly height: number;
  readonly hubs: ReadonlyArray<TareMemoryMapHub>;
  readonly nodes: ReadonlyArray<TareMemoryMapNode>;
  readonly edges: ReadonlyArray<TareMemoryMapEdge>;
}

/** The room the map is drawn in, in screen pixels. */
export interface TareMemoryMapPane {
  readonly width: number;
  readonly height: number;
}

const EVERYWHERE = "everywhere";
const DEFAULT_PANE: TareMemoryMapPane = { width: 960, height: 600 };
// Distances inside a cluster at scale 1; the scale is what makes the whole fit its pane.
const HUB_CORE = 10;
const SPACING = 21;
const SCALE_MIN = 0.35;
const SCALE_MAX = 1.6;
// Screen pixels at any scale: a dot stays big enough to click and a name big enough to read.
const DOT_MIN = 4;
const CLUSTER_PAD = 14;
const CLUSTER_GAP = 20;
const HUB_LABEL_ROOM = 22;
const HUB_LABEL_MAX = 22;
const HUB_LABEL_CHAR = 7;
const MARGIN = 16;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const LABEL_MAX = 24;

/** How much of a node is drawn: a dot, then its name, then a line of what it says, then a card. */
export type TareMemoryMapDetail = 0 | 1 | 2 | 3;

const DETAIL_ZOOMS = [2.2, 4, 8] as const;
const DETAIL_SLACK = 0.9;

/**
 * The detail a zoom level shows. A level already shown is kept until the zoom falls a little below
 * where it appeared, so a zoom resting on a threshold does not flick between two drawings.
 */
export function tareMemoryMapDetail(
  zoom: number,
  shown: TareMemoryMapDetail = 0,
): TareMemoryMapDetail {
  let detail: TareMemoryMapDetail = 0;
  for (const [index, at] of DETAIL_ZOOMS.entries()) {
    if (zoom < (shown > index ? at * DETAIL_SLACK : at)) break;
    detail = (index + 1) as TareMemoryMapDetail;
  }
  return detail;
}

export const TARE_MEMORY_MAP_ZOOM_MIN = 0.5;
export const TARE_MEMORY_MAP_ZOOM_MAX = 12;

/** Where the map is moved and zoomed to, in the drawing's own units, and how much a node shows. */
export interface TareMemoryMapView {
  readonly x: number;
  readonly y: number;
  readonly k: number;
  readonly detail: TareMemoryMapDetail;
}

export interface TareMemoryMapPoint {
  readonly x: number;
  readonly y: number;
}

export const TARE_MEMORY_MAP_HOME: TareMemoryMapView = { x: 0, y: 0, k: 1, detail: 0 };

/** With this few entries there is room for every name from the start. */
const LABEL_FEW = 24;
/** Past this zoom a dot stops growing on screen, which leaves the room for what is written. */
const DOT_ZOOM = 2;
const SUMMARY_MAX = 64;

/** The drawing's own units to a screen pixel: 1 when the map fits the room it was laid out for. */
export const tareMemoryMapFit = (map: TareMemoryMap, pane: TareMemoryMapPane | null) =>
  pane === null ? 1 : Math.max(map.width / pane.width, map.height / pane.height);

/** A place in the pane, in screen pixels from its top left, as a place in the unzoomed drawing. */
export const tareMemoryMapPoint = (
  map: TareMemoryMap,
  pane: TareMemoryMapPane,
  at: TareMemoryMapPoint,
): TareMemoryMapPoint => {
  const fit = tareMemoryMapFit(map, pane);
  return {
    x: (at.x - pane.width / 2) * fit + map.width / 2,
    y: (at.y - pane.height / 2) * fit + map.height / 2,
  };
};

/** The view zoomed by a factor, inside the zoom's limits, with `origin` staying where it is. */
export function tareMemoryMapZoomed(
  view: TareMemoryMapView,
  factor: number,
  origin: TareMemoryMapPoint,
): TareMemoryMapView {
  const k = Math.min(TARE_MEMORY_MAP_ZOOM_MAX, Math.max(TARE_MEMORY_MAP_ZOOM_MIN, view.k * factor));
  return {
    k,
    detail: tareMemoryMapDetail(k, view.detail),
    x: origin.x - ((origin.x - view.x) / view.k) * k,
    y: origin.y - ((origin.y - view.y) / view.k) * k,
  };
}

/** The detail a map is drawn at: a small one has its names written whatever the zoom. */
export const tareMemoryMapDetailShown = (
  map: TareMemoryMap,
  detail: TareMemoryMapDetail,
): TareMemoryMapDetail => (map.nodes.length <= LABEL_FEW && detail === 0 ? 1 : detail);

/**
 * What a dot's radius is multiplied by at a zoom: it stops growing on screen past `DOT_ZOOM`, and
 * is never under a size that can be chosen, whatever the picture was shrunk by to fit. `px` is a
 * screen pixel in the units drawn inside the zoomed group.
 */
export const tareMemoryMapDotScale = (r: number, zoom: number, px: number) =>
  Math.max(Math.min(1, DOT_ZOOM / zoom), (DOT_MIN * px) / r);

/** Whether a node is on screen, with a margin for what is half in view. */
export function tareMemoryMapInView(
  map: TareMemoryMap,
  view: TareMemoryMapView,
  node: TareMemoryMapPoint,
) {
  const pad = Math.max(map.width, map.height) / view.k;
  const x = (node.x * view.k + view.x - map.width / 2) / view.k;
  const y = (node.y * view.k + view.y - map.height / 2) / view.k;
  return Math.abs(x) < pad && Math.abs(y) < pad;
}

/** What a node says, cut to the one line there is room for beside it. */
export const tareMemoryMapSummaryLine = (node: TareMemoryMapNode) => cut(node.summary, SUMMARY_MAX);

/**
 * The row a touch chooses: the nearest dot within `reach` of it, else a suggested link that close.
 * `at` and `reach` are in the units drawn inside the zoomed group.
 */
export function tareMemoryMapHit(
  map: TareMemoryMap,
  at: TareMemoryMapPoint,
  reach: number,
): string | null {
  let chosen: string | null = null;
  let nearest = reach;
  for (const node of map.nodes) {
    const distance = Math.hypot(node.x - at.x, node.y - at.y);
    if (distance <= nearest) [chosen, nearest] = [node.key, distance];
  }
  if (chosen !== null) return chosen;
  const byKey = new Map(map.nodes.map((node) => [node.key, node]));
  for (const edge of map.edges) {
    const from = byKey.get(edge.from);
    const to = byKey.get(edge.to);
    if (edge.row === undefined || from === undefined || to === undefined) continue;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const along = Math.min(
      1,
      Math.max(0, ((at.x - from.x) * dx + (at.y - from.y) * dy) / (dx * dx + dy * dy || 1)),
    );
    const distance = Math.hypot(from.x + along * dx - at.x, from.y + along * dy - at.y);
    if (distance <= nearest) [chosen, nearest] = [edge.row, distance];
  }
  return chosen;
}

const byText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
const round = (value: number) => Math.round(value * 10) / 10;

const applies = (row: TareMemoryRow) => (row.kind === "entry" ? row.entry : row.proposal);

/** The hubs a row applies to, the one it is drawn around first. */
function hubsOf(row: TareMemoryRow): ReadonlyArray<string> {
  const { scope, projects, tools } = applies(row);
  const keys = [
    ...(scope === "universal" ? [] : projects.map((project) => `project:${project}`)),
    ...(scope === "universal" ? [] : tools.map((tool) => `tool:${tool}`)),
  ];
  return keys.length === 0 ? [EVERYWHERE] : [...new Set(keys)];
}

function markOf(row: TareMemoryRow, stale: ReadonlySet<string>): TareMemoryMapMark {
  const state = tareMemoryRowState(row);
  if (state === "proposed" || state === "contested") return "needs-a-look";
  if (state === "archived" || state === "superseded") return "archived";
  if (state === "review-due") return "due";
  return row.kind === "entry" && stale.has(row.entry.name) ? "due" : "active";
}

const cut = (text: string, max = LABEL_MAX) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

interface Cluster {
  readonly key: string;
  readonly held: ReadonlyArray<TareMemoryRow>;
  readonly label: string;
}

interface Shelf {
  readonly clusters: ReadonlyArray<Cluster>;
  readonly width: number;
  readonly height: number;
}

const clusterRadius = (cluster: Cluster, scale: number) =>
  (HUB_CORE + SPACING * Math.sqrt(cluster.held.length)) * scale + CLUSTER_PAD;

/** The width a cluster takes on its shelf: its circle, or its name where that is wider. */
const clusterWidth = (cluster: Cluster, scale: number) =>
  Math.max(2 * clusterRadius(cluster, scale), (cluster.label.length || 10) * HUB_LABEL_CHAR);

/**
 * Shelf packing: rows of circles, the biggest first, each row as wide as the pane allows and as
 * tall as its first circle with room above for the hubs' names. Null when a circle is wider than
 * the pane or the rows are taller than it.
 */
function shelve(
  clusters: ReadonlyArray<Cluster>,
  scale: number,
  pane: TareMemoryMapPane,
): ReadonlyArray<Shelf> | null {
  const room = pane.width - 2 * MARGIN;
  const shelves: Array<{ clusters: Cluster[]; width: number; height: number }> = [];
  for (const cluster of clusters) {
    const width = clusterWidth(cluster, scale);
    if (width > room) return null;
    const shelf = shelves.at(-1);
    if (shelf !== undefined && shelf.width + CLUSTER_GAP + width <= room) {
      shelf.clusters.push(cluster);
      shelf.width += CLUSTER_GAP + width;
    } else {
      shelves.push({
        clusters: [cluster],
        width,
        height: HUB_LABEL_ROOM + 2 * clusterRadius(cluster, scale),
      });
    }
  }
  const height = shelves.reduce((sum, shelf) => sum + shelf.height + CLUSTER_GAP, -CLUSTER_GAP);
  return height <= pane.height - 2 * MARGIN ? shelves : null;
}

/**
 * The biggest scale at which every cluster fits the pane, so the map fills it at first sight.
 * Memory too big for the pane at the smallest scale is laid out in a larger room of the same
 * shape, which the picture then shrinks to fit; zooming in brings it back to size.
 */
function fit(clusters: ReadonlyArray<Cluster>, pane: TareMemoryMapPane) {
  let room = pane;
  let shelves = shelve(clusters, SCALE_MIN, room);
  while (shelves === null) {
    room = { width: room.width * 1.2, height: room.height * 1.2 };
    shelves = shelve(clusters, SCALE_MIN, room);
  }
  let scale = SCALE_MIN;
  if (room === pane) {
    let over = SCALE_MAX;
    for (let step = 0; step < 12; step++) {
      const tried = step === 0 ? SCALE_MAX : (scale + over) / 2;
      const packed = shelve(clusters, tried, room);
      if (packed === null) over = tried;
      else [scale, shelves] = [tried, packed];
      if (scale === SCALE_MAX) break;
    }
  }
  return { room, scale, shelves };
}

/**
 * tare's memory as a picture: a hub for each place that holds something, each row drawn around the
 * first hub it applies to, and lines for what links to what. Laid out from the rows and the pane's
 * size alone, so the same memory always draws the same picture; a unit is a screen pixel when it fits.
 */
export function tareMemoryMap(
  rows: ReadonlyArray<TareMemoryRow>,
  staleNames: ReadonlySet<string> = new Set(),
  marks: ReadonlyMap<string, TareMemoryMark> = new Map(),
  pane: TareMemoryMapPane = DEFAULT_PANE,
  titles?: TareProjectTitles,
): TareMemoryMap {
  const drawn = rows.filter((row) => row.kind === "entry" || row.proposal.kind !== "link");
  const members = new Map<string, TareMemoryRow[]>();
  for (const row of drawn) {
    const home = hubsOf(row)[0] ?? EVERYWHERE;
    members.set(home, [...(members.get(home) ?? []), row]);
  }

  const clusters = [...members.entries()]
    .map(([key, held]): Cluster => {
      const name = key.split(":").slice(1).join(":");
      return { key, held, label: cut(tareProjectLabel(name, titles).label, HUB_LABEL_MAX) };
    })
    .sort((left, right) => right.held.length - left.held.length || byText(left.key, right.key));

  const { room, scale, shelves } = fit(clusters, {
    width: Math.max(pane.width, 2 * MARGIN + 1),
    height: Math.max(pane.height, 2 * MARGIN + 1),
  });
  const hubs: TareMemoryMapHub[] = [];
  const nodes: TareMemoryMapNode[] = [];
  const packed = shelves.reduce((sum, shelf) => sum + shelf.height, 0);
  // What height is left over is shared out around the rows, so they spread down the pane.
  const between = (room.height - packed) / (shelves.length + 1);
  let top = between;
  for (const shelf of shelves) {
    let left = (room.width - shelf.width) / 2;
    for (const cluster of shelf.clusters) {
      const r = clusterRadius(cluster, scale);
      const width = clusterWidth(cluster, scale);
      const cx = left + width / 2;
      const cy = top + HUB_LABEL_ROOM + (shelf.height - HUB_LABEL_ROOM) / 2;
      const [kind, ...rest] = cluster.key.split(":");
      hubs.push({
        key: cluster.key,
        kind: kind === "project" || kind === "tool" ? kind : "everywhere",
        name: rest.join(":"),
        label: cluster.label,
        count: cluster.held.length,
        x: round(cx),
        y: round(cy),
        r: round(r),
      });
      cluster.held.forEach((row, index) => {
        // A sunflower spiral: even spacing at any count, and one more row never moves the others.
        const distance = (HUB_CORE + SPACING * Math.sqrt(index + 0.5)) * scale;
        const angle = index * GOLDEN_ANGLE;
        const used = row.kind === "entry" ? row.entry.injected + 2 * row.entry.injectedRecently : 0;
        nodes.push({
          key: row.key,
          label: cut(row.kind === "entry" ? row.entry.name : row.proposal.text),
          name: row.kind === "entry" ? row.entry.name : row.proposal.text,
          used: row.kind === "entry" ? row.entry.injected : 0,
          links: row.kind === "entry" ? row.entry.links.length + row.entry.backlinks.length : 0,
          summary: row.kind === "entry" ? row.entry.summary : row.proposal.text,
          mark: markOf(row, staleNames),
          activity: row.kind === "entry" ? (marks.get(row.entry.name) ?? null) : null,
          hub: cluster.key,
          x: round(cx + distance * Math.cos(angle)),
          y: round(cy + distance * Math.sin(angle)),
          // Use adds less where the dots sit closer, so neighbours never touch.
          r: round(DOT_MIN + Math.min(5, Math.sqrt(used)) * Math.min(1, scale)),
        });
      });
      left += width + CLUSTER_GAP;
    }
    top += shelf.height + between;
  }

  const placed = new Set(nodes.map((node) => node.key));
  const edges = new Map<string, TareMemoryMapEdge>();
  const join = (edge: Omit<TareMemoryMapEdge, "key">) => {
    if (edge.from === edge.to || !placed.has(edge.from)) return;
    // A second place an entry applies to is only drawn when something is held there.
    if (!(edge.kind === "also-in" ? members : placed).has(edge.to)) return;
    const [low, high] = [edge.from, edge.to].sort(byText);
    const key = edge.kind === "also-in" ? `also:${edge.from}>${edge.to}` : `${low}~${high}`;
    // A link both ways is one line, and what is already linked is not also a suggestion.
    if (!edges.has(key) || edge.kind === "replaced") edges.set(key, { ...edge, key });
  };
  for (const row of drawn) {
    for (const hub of hubsOf(row).slice(1)) join({ kind: "also-in", from: row.key, to: hub });
    if (row.kind !== "entry") continue;
    for (const name of row.entry.links) {
      join({ kind: "link", from: row.key, to: `entry:${name}` });
    }
    if (row.entry.supersededBy !== null) {
      join({ kind: "replaced", from: row.key, to: `entry:${row.entry.supersededBy}` });
    }
  }
  for (const row of rows) {
    if (row.kind !== "proposal" || row.proposal.kind !== "link") continue;
    join({
      kind: "suggested",
      from: `entry:${row.proposal.target}`,
      to: `entry:${row.proposal.text}`,
      row: row.key,
    });
  }

  return {
    width: round(room.width),
    height: round(room.height),
    hubs,
    nodes,
    edges: [...edges.values()],
  };
}

const RING_GAP = 90;
const RING_SPACING = 46;
const RING_REACH = 2;
const RING_MARGIN = 60;

/**
 * The same memory drawn around one entry: what it links to on the first ring, what those link to
 * on the second, and nothing further. Null when the entry is not on the map or links to nothing,
 * so there is no picture to draw.
 */
export function tareMemoryMapAround(map: TareMemoryMap, centre: string): TareMemoryMap | null {
  const byKey = new Map(map.nodes.map((node) => [node.key, node]));
  if (!byKey.has(centre)) return null;
  const joined = map.edges.filter((edge) => edge.kind !== "also-in");
  const hops = new Map([[centre, 0]]);
  for (let hop = 1; hop <= RING_REACH; hop++) {
    for (const edge of joined) {
      for (const [near, far] of [
        [edge.from, edge.to],
        [edge.to, edge.from],
      ] as const) {
        if (hops.get(near) === hop - 1 && !hops.has(far)) hops.set(far, hop);
      }
    }
  }
  if (hops.size === 1) return null;

  const rings = Array.from({ length: RING_REACH }, (_, index) =>
    [...hops].filter(([, hop]) => hop === index + 1).map(([key]) => key),
  );
  const radii: number[] = [];
  for (const ring of rings) {
    const fits = (ring.length * RING_SPACING) / (2 * Math.PI);
    radii.push(Math.max((radii.at(-1) ?? 0) + RING_GAP, fits));
  }
  const reach = radii[rings.findLastIndex((ring) => ring.length > 0)] ?? RING_GAP;
  const height = 2 * (reach + RING_MARGIN);
  // Names are written to the right of each dot, so the picture is wider than it is tall.
  const width = height * 1.8;
  const place = (key: string, x: number, y: number) => {
    const node = byKey.get(key);
    return node ? [{ ...node, x: round(x), y: round(y) }] : [];
  };
  return {
    width: round(width),
    height: round(height),
    hubs: [],
    nodes: [
      ...place(centre, width / 2, height / 2),
      ...rings.flatMap((ring, index) =>
        ring.flatMap((key, slot) => {
          // Each ring starts a half-step round from the last, so names do not stack in a line.
          const angle = ((slot + index / 2) / ring.length) * 2 * Math.PI - Math.PI / 2;
          const radius = radii[index] ?? RING_GAP;
          return place(
            key,
            width / 2 + radius * Math.cos(angle),
            height / 2 + radius * Math.sin(angle),
          );
        }),
      ),
    ],
    edges: joined.filter((edge) => hops.has(edge.from) && hops.has(edge.to)),
  };
}
