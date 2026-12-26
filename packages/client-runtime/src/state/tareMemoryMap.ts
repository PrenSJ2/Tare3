import { tareMemoryRowState, type TareMemoryRow } from "./tareLibrary.ts";
import type { TareMemoryMark } from "./tareMemoryActivity.ts";

/** What a node's colour says; the list's states, folded to the four a legend can hold. */
export type TareMemoryMapMark = "active" | "needs-a-look" | "due" | "archived";

export interface TareMemoryMapHub {
  readonly key: string;
  readonly kind: "project" | "tool" | "everywhere";
  /** The project or tool; empty for what holds everywhere. */
  readonly name: string;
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

const EVERYWHERE = "everywhere";
const HUB_CORE = 10;
const HUB_LABEL_ROOM = 20;
const SPACING = 21;
const CLUSTER_PAD = 18;
const CLUSTER_GAP = 44;
const MARGIN = 40;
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

const cut = (text: string) => (text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text);

/**
 * tare's memory as a picture: a hub for each project and tool (and one for what holds everywhere),
 * each row drawn around the first hub it applies to, and lines for what links to what. The layout
 * is worked out once from the rows alone, with no simulation and no randomness, so the same
 * memory always draws the same picture.
 */
export function tareMemoryMap(
  rows: ReadonlyArray<TareMemoryRow>,
  staleNames: ReadonlySet<string> = new Set(),
  marks: ReadonlyMap<string, TareMemoryMark> = new Map(),
): TareMemoryMap {
  const drawn = rows.filter((row) => row.kind === "entry" || row.proposal.kind !== "link");
  const members = new Map<string, TareMemoryRow[]>();
  for (const row of drawn) {
    const home = hubsOf(row)[0] ?? EVERYWHERE;
    members.set(home, [...(members.get(home) ?? []), row]);
  }
  // A hub with nothing drawn around it still stands where a row elsewhere applies to it too.
  for (const row of drawn) {
    for (const key of hubsOf(row)) if (!members.has(key)) members.set(key, []);
  }

  const clusters = [...members.entries()]
    .map(([key, held]) => ({
      key,
      held,
      r: HUB_CORE + SPACING * Math.sqrt(held.length) + CLUSTER_PAD,
    }))
    .sort((left, right) => right.held.length - left.held.length || byText(left.key, right.key));

  // Shelf packing: rows of circles, the widest first, to a width that keeps the whole wider than tall,
  // the shape of the pane it is drawn in. Each shelf leaves room above for the hubs' names.
  const area = clusters.reduce((sum, cluster) => sum + (2 * cluster.r + CLUSTER_GAP) ** 2, 0);
  const widest = clusters[0] ? 2 * clusters[0].r : 0;
  const rowWidth = Math.max(widest, Math.sqrt(area) * 1.8);
  const hubs: TareMemoryMapHub[] = [];
  const nodes: TareMemoryMapNode[] = [];
  let x = MARGIN;
  let y = MARGIN;
  let shelf = 0;
  let width = 0;
  for (const cluster of clusters) {
    const size = 2 * cluster.r;
    if (x > MARGIN && x + size > MARGIN + rowWidth) {
      x = MARGIN;
      y += HUB_LABEL_ROOM + shelf + CLUSTER_GAP;
      shelf = 0;
    }
    if (shelf === 0) shelf = size;
    const cx = x + cluster.r;
    const cy = y + HUB_LABEL_ROOM + shelf / 2;
    const [kind, ...rest] = cluster.key.split(":");
    hubs.push({
      key: cluster.key,
      kind: kind === "project" || kind === "tool" ? kind : "everywhere",
      name: rest.join(":"),
      count: cluster.held.length,
      x: round(cx),
      y: round(cy),
      r: round(cluster.r),
    });
    cluster.held.forEach((row, index) => {
      // A sunflower spiral: even spacing at any count, and one more row never moves the others.
      const distance = HUB_CORE + SPACING * Math.sqrt(index + 0.5);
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
        r: round(4 + Math.min(5, Math.sqrt(used))),
      });
    });
    x += size + CLUSTER_GAP;
    width = Math.max(width, x - CLUSTER_GAP + MARGIN);
  }

  const placed = new Set(nodes.map((node) => node.key));
  const edges = new Map<string, TareMemoryMapEdge>();
  const join = (edge: Omit<TareMemoryMapEdge, "key">) => {
    if (edge.from === edge.to || !placed.has(edge.from)) return;
    if (edge.kind !== "also-in" && !placed.has(edge.to)) return;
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
    width: round(Math.max(width, 2 * MARGIN)),
    height: round(y + HUB_LABEL_ROOM + shelf + MARGIN),
    hubs,
    nodes,
    edges: [...edges.values()],
  };
}

const RING_GAP = 90;
const RING_SPACING = 46;
const RING_REACH = 2;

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
  const height = 2 * (reach + MARGIN + HUB_LABEL_ROOM);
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
