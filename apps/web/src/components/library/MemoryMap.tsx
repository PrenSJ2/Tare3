import type { TareMemoryRow } from "@t3tools/client-runtime/state/tare-library";
import type { TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import {
  tareMemoryMap,
  tareMemoryMapAround,
  tareMemoryMapDetail,
  type TareMemoryMap,
  type TareMemoryMapDetail,
  type TareMemoryMapEdge,
  type TareMemoryMapMark,
  type TareMemoryMapPane,
} from "@t3tools/client-runtime/state/tare-memory-map";
import type {
  TareMemoryMark,
  TareMemoryRecency,
} from "@t3tools/client-runtime/state/tare-memory-activity";
import { MinusIcon, OrbitIcon, PlusIcon, ScanIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import { Button } from "~/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 12;
/** With this few entries there is room for every name from the start. */
const LABEL_FEW = 24;
/** Past this zoom a dot stops growing on screen, which leaves the room for what is written. */
const DOT_ZOOM = 2;
/** On screen, whatever the zoom: a dot big enough to click and a hub's name big enough to read. */
const DOT_MIN_PX = 4;
const HUB_LABEL_PX = 12;
const SUMMARY_MAX = 64;
const CARD_WIDTH = 220;
const CARD_HEIGHT = 96;

const MARK_FILL: Record<TareMemoryMapMark, string> = {
  active: "fill-success",
  "needs-a-look": "fill-info",
  due: "fill-warning",
  archived: "fill-muted-foreground/40",
};

const EDGE_STROKE: Record<TareMemoryMapEdge["kind"], string> = {
  link: "stroke-foreground/45",
  replaced: "stroke-warning/70",
  suggested: "stroke-info/70",
  "also-in": "stroke-border",
};

/** A ring just drawn is plain; an earlier one is faint, so a map full of them still reads. */
const RING_STROKE: Record<TareMemoryRecency, string> = {
  now: "stroke-foreground",
  recent: "stroke-foreground/35",
};
const RING_WIDTH: Record<TareMemoryRecency, number> = { now: 1.75, recent: 1 };
const writeDash = (scale: number) => `${2.5 * scale} ${2 * scale}`;

interface View {
  readonly x: number;
  readonly y: number;
  readonly k: number;
  readonly detail: TareMemoryMapDetail;
}

const HOME: View = { x: 0, y: 0, k: 1, detail: 0 };
const NOTHING: TareMemoryMap = { width: 1, height: 1, hubs: [], nodes: [], edges: [] };

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function LegendItem({
  swatch,
  title,
  children,
}: {
  readonly swatch: ReactNode;
  /** The longer account of a short legend word, shown on hover. */
  readonly title?: string;
  readonly children: ReactNode;
}) {
  const item = <span className="flex items-center gap-1.5 whitespace-nowrap" />;
  return (
    <Tooltip disabled={title === undefined}>
      <TooltipTrigger render={item}>
        {swatch}
        {children}
      </TooltipTrigger>
      <TooltipPopup>{title}</TooltipPopup>
    </Tooltip>
  );
}

const dot = (mark: TareMemoryMapMark) => (
  <svg aria-hidden viewBox="0 0 10 10" className="size-2.5">
    <circle cx="5" cy="5" r="5" className={MARK_FILL[mark]} />
  </svg>
);

const line = (kind: TareMemoryMapEdge["kind"]) => (
  <svg aria-hidden viewBox="0 0 18 6" className="h-1.5 w-4.5">
    <line
      x1="0"
      y1="3"
      x2="18"
      y2="3"
      strokeWidth="1.5"
      strokeDasharray={kind === "suggested" ? "3 3" : undefined}
      className={EDGE_STROKE[kind]}
    />
  </svg>
);

const ring = (written: boolean) => (
  <svg aria-hidden viewBox="0 0 12 12" className="size-3">
    <circle
      cx="6"
      cy="6"
      r="4.75"
      fill="none"
      strokeWidth="1.5"
      strokeDasharray={written ? writeDash(1) : undefined}
      className={RING_STROKE.now}
    />
  </svg>
);

/**
 * tare's memory drawn as hubs and what sits around them. The picture is laid out by
 * `tareMemoryMap` for the room it is drawn in, so it fills that room at first sight; nothing here
 * animates but a ring fading in once when it first appears, and panning or zooming only moves one
 * transform.
 */
export function MemoryMap({
  rows,
  titles,
  stale,
  marks,
  selectedKey,
  onSelect,
}: {
  readonly rows: ReadonlyArray<TareMemoryRow>;
  readonly titles: TareProjectTitles | undefined;
  /** The names of entries whose files have changed since they were saved. */
  readonly stale: ReadonlySet<string>;
  readonly marks: ReadonlyMap<string, TareMemoryMark>;
  readonly selectedKey: string | null;
  readonly onSelect: (key: string) => void;
}) {
  const gt = useGT();
  const [view, setView] = useState<View>(HOME);
  const [around, setAround] = useState(false);
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const [pane, setPane] = useState<TareMemoryMapPane | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the canvas before paint and through a ResizeObserver: the map is laid out for its size
  useLayoutEffect(() => {
    if (canvas === null) return;
    const measure = () => {
      const box = canvas.getBoundingClientRect();
      const width = Math.round(box.width);
      const height = Math.round(box.height);
      if (width === 0 || height === 0) return;
      setPane((held) =>
        held?.width === width && held.height === height ? held : { width, height },
      );
    };
    measure();
    return observeResize(canvas, measure);
  }, [canvas]);
  const whole = pane === null ? NOTHING : tareMemoryMap(rows, stale, marks, pane, titles);
  const linked = selectedKey === null ? null : tareMemoryMapAround(whole, selectedKey);
  const ringed = around && linked !== null;
  const map = ringed ? linked : whole;
  /** The drawing's own units to a screen pixel: 1 when the map fits the room it was laid out for. */
  const fit = pane === null ? 1 : Math.max(map.width / pane.width, map.height / pane.height);
  /** A screen pixel in the units drawn inside the zoomed group. */
  const px = fit / view.k;
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const at = new Map<string, { x: number; y: number }>([
    ...map.hubs.map((hub) => [hub.key, hub] as const),
    ...map.nodes.map((node) => [node.key, node] as const),
  ]);
  const detail = map.nodes.length <= LABEL_FEW ? Math.max(1, view.detail) : view.detail;
  // What is written is only drawn for what is on screen, with a margin for what is half in view.
  const inView = (node: { x: number; y: number }) => {
    const pad = Math.max(map.width, map.height) / view.k;
    const x = (node.x * view.k + view.x - map.width / 2) / view.k;
    const y = (node.y * view.k + view.y - map.height / 2) / view.k;
    return Math.abs(x) < pad && Math.abs(y) < pad;
  };

  const zoomBy = (factor: number, origin?: { x: number; y: number }) =>
    setView((current) => {
      const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, current.k * factor));
      // The buttons zoom in on the chosen entry, so getting closer does not lose it.
      const chosen = selectedKey === null ? undefined : at.get(selectedKey);
      const cx = origin?.x ?? (chosen ? chosen.x * current.k + current.x : map.width / 2);
      const cy = origin?.y ?? (chosen ? chosen.y * current.k + current.y : map.height / 2);
      // Keep that point (under the pointer, the chosen entry, or the middle) where it is.
      return {
        k,
        detail: tareMemoryMapDetail(k, current.detail),
        x: cx - ((cx - current.x) / current.k) * k,
        y: cy - ((cy - current.y) / current.k) * k,
      };
    });
  const pointIn = (clientX: number, clientY: number) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return undefined;
    return {
      x: (clientX - box.left - box.width / 2) * fit + map.width / 2,
      y: (clientY - box.top - box.height / 2) * fit + map.height / 2,
    };
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const held = drag.current;
    if (held === null) return;
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    if (!held.moved && Math.hypot(dx, dy) < 4) return;
    if (!held.moved) event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, moved: true };
    setView((current) => ({ ...current, x: current.x + dx * fit, y: current.y + dy * fit }));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = map.nodes.findIndex((node) => node.key === selectedKey);
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    const next =
      event.key === "Home"
        ? map.nodes[0]
        : event.key === "End"
          ? map.nodes.at(-1)
          : step === 0
            ? undefined
            : map.nodes[(index + step + map.nodes.length) % map.nodes.length];
    if (next === undefined) return;
    event.preventDefault();
    onSelect(next.key);
  };

  return (
    <div className="flex h-full min-h-80 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <LegendItem swatch={dot("active")} title={gt`In force. A bigger dot is used more.`}>
          <T context="map legend, a memory entry in force">In force</T>
        </LegendItem>
        <LegendItem swatch={dot("needs-a-look")} title={gt`Proposed or disputed: waiting on you`}>
          <T context="map legend, short: proposed or disputed, waiting on the developer">Waiting</T>
        </LegendItem>
        <LegendItem swatch={dot("due")} title={gt`Due for review, or its files have changed`}>
          <T context="map legend, short: due for review or out of date">Due</T>
        </LegendItem>
        <LegendItem swatch={dot("archived")} title={gt`Archived or replaced`}>
          <T context="map legend, short: archived or replaced">Archived</T>
        </LegendItem>
        <LegendItem swatch={line("link")}>
          <T context="map legend, one entry links to another">Linked</T>
        </LegendItem>
        <LegendItem swatch={line("suggested")} title={gt`A link tare suggests`}>
          <T context="map legend, short: a link tare suggests">Suggested</T>
        </LegendItem>
        <LegendItem
          swatch={ring(false)}
          title={gt`A conversation was given it lately. A fainter ring is older.`}
        >
          <T context="map legend, a ring round an entry a conversation was given lately">
            Read lately
          </T>
        </LegendItem>
        <LegendItem
          swatch={ring(true)}
          title={gt`Saved or edited lately. A fainter ring is older.`}
        >
          <T context="map legend, a ring round an entry that was saved or edited lately">
            Saved lately
          </T>
        </LegendItem>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="icon-xs"
            variant={ringed ? "secondary" : "ghost"}
            aria-pressed={ringed}
            disabled={linked === null}
            aria-label={gt`Show only what the chosen entry links to`}
            title={gt`Show only what the chosen entry links to`}
            onClick={() => {
              setAround((on) => !on);
              setView(HOME);
            }}
          >
            <OrbitIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Zoom out`}
            onClick={() => zoomBy(1 / 1.4)}
          >
            <MinusIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Zoom in`}
            onClick={() => zoomBy(1.4)}
          >
            <PlusIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Show the whole map`}
            onClick={() => setView(HOME)}
          >
            <ScanIcon />
          </Button>
        </div>
      </div>
      <div
        ref={setCanvas}
        role="listbox"
        tabIndex={0}
        aria-label={gt`Memory map. Arrow keys move between entries.`}
        aria-activedescendant={selectedKey ? `memory-map-${selectedKey}` : undefined}
        className="min-h-0 flex-1 overflow-hidden rounded-xl bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onKeyDown={onKeyDown}
      >
        <svg
          ref={svg}
          viewBox={`0 0 ${map.width} ${map.height}`}
          className="size-full cursor-grab touch-none select-none active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(event) =>
            zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15, pointIn(event.clientX, event.clientY))
          }
        >
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {map.hubs.map((hub) => (
              <g key={hub.key}>
                <circle
                  cx={hub.x}
                  cy={hub.y}
                  r={hub.r}
                  className="fill-background/60 stroke-border"
                  strokeWidth={px}
                />
                <text
                  x={hub.x}
                  y={hub.y - hub.r - (6 * fit) / view.k ** 0.8}
                  textAnchor="middle"
                  fontSize={(HUB_LABEL_PX * fit) / view.k ** 0.8}
                  className={cn(
                    "pointer-events-none font-medium",
                    hub.kind === "tool" ? "fill-muted-foreground" : "fill-foreground",
                  )}
                >
                  {hub.kind === "everywhere"
                    ? gt({ context: "applies in every project" })`Everywhere`
                    : hub.label}
                </text>
              </g>
            ))}
            {map.edges.map((edge) => {
              const from = at.get(edge.from);
              const to = at.get(edge.to);
              if (!from || !to) return null;
              const row = edge.row;
              return (
                <line
                  key={edge.key}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  strokeWidth={((edge.kind === "also-in" ? 0.75 : 1.5) * fit) / view.k ** 0.8}
                  strokeDasharray={
                    edge.kind === "suggested"
                      ? `${4 * fit} ${4 * fit}`
                      : edge.kind === "also-in"
                        ? `${fit} ${4 * fit}`
                        : undefined
                  }
                  className={cn(
                    EDGE_STROKE[edge.kind],
                    row ? "cursor-pointer" : "pointer-events-none",
                  )}
                  onClick={row ? () => onSelect(row) : undefined}
                />
              );
            })}
            {map.nodes.map((node) => {
              const selected = node.key === selectedKey;
              // Never under a clickable size, whatever the picture was shrunk by to fit.
              const shrink = Math.max(Math.min(1, DOT_ZOOM / view.k), (DOT_MIN_PX * px) / node.r);
              const r = node.r * shrink;
              const read = node.activity?.read ?? null;
              const saved = node.activity?.written ?? null;
              const written = selected || (detail >= 1 && (detail === 1 || inView(node)));
              const card = written && detail === 3;
              // Around one entry, names are written away from the middle so they do not cross it.
              const above = ringed && selected;
              const leftward = ringed && !selected && node.x < map.width / 2 - 1;
              const textX = above ? node.x : leftward ? node.x - r - 3 * px : node.x + r + 3 * px;
              return (
                <g
                  key={node.key}
                  id={`memory-map-${node.key}`}
                  role="option"
                  aria-selected={selected}
                  aria-label={node.summary}
                  className="cursor-pointer"
                  onClick={() => {
                    if (!drag.current?.moved) onSelect(node.key);
                  }}
                >
                  <title>{node.summary}</title>
                  {read ? (
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={r + 2.5 * shrink}
                      fill="none"
                      strokeWidth={RING_WIDTH[read] * shrink}
                      className={cn(
                        RING_STROKE[read],
                        "pointer-events-none transition-opacity duration-500 starting:opacity-0 motion-reduce:transition-none",
                      )}
                    />
                  ) : null}
                  {saved ? (
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={r + (read ? 5 : 2.5) * shrink}
                      fill="none"
                      strokeWidth={RING_WIDTH[saved] * shrink}
                      strokeDasharray={writeDash(shrink)}
                      className={cn(
                        RING_STROKE[saved],
                        "pointer-events-none transition-opacity duration-500 starting:opacity-0 motion-reduce:transition-none",
                      )}
                    />
                  ) : null}
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={r}
                    strokeWidth={selected ? 2.5 * px : 0}
                    className={cn(MARK_FILL[node.mark], "stroke-foreground")}
                  />
                  {card ? (
                    <g
                      transform={`translate(${node.x + r + 4 * px} ${node.y - (CARD_HEIGHT / 2) * px}) scale(${px})`}
                    >
                      <foreignObject width={CARD_WIDTH} height={CARD_HEIGHT}>
                        <div
                          className={cn(
                            "flex h-full flex-col gap-0.5 overflow-hidden rounded-md border bg-popover px-2 py-1.5 text-xs leading-snug text-popover-foreground",
                            selected ? "border-foreground" : "border-border",
                          )}
                        >
                          <span className="truncate font-medium">{node.name}</span>
                          <span className="line-clamp-3 text-muted-foreground">{node.summary}</span>
                          <span className="mt-auto truncate text-muted-foreground/80">
                            {gt`Used: ${{ used: node.used }} · Links: ${{ links: node.links }}`}
                          </span>
                        </div>
                      </foreignObject>
                    </g>
                  ) : written ? (
                    <text
                      x={textX}
                      y={above ? node.y - r - (detail === 2 ? 20 : 6) * px : node.y}
                      textAnchor={above ? "middle" : leftward ? "end" : "start"}
                      dominantBaseline={above || detail === 2 ? "auto" : "central"}
                      fontSize={(selected ? 13 : 12) * px}
                      className={cn(
                        "pointer-events-none",
                        selected ? "fill-foreground font-medium" : "fill-muted-foreground",
                      )}
                    >
                      {detail === 2 ? node.name : node.label}
                      {detail === 2 ? (
                        <tspan
                          x={textX}
                          dy={14 * px}
                          fontSize={11 * px}
                          className="fill-muted-foreground/80 font-normal"
                        >
                          {cut(node.summary, SUMMARY_MAX)}
                        </tspan>
                      ) : null}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}
