import type {
  TareMemoryMap,
  TareMemoryMapEdge,
  TareMemoryMapMark,
} from "@t3tools/client-runtime/state/tare-memory-map";
import { MinusIcon, PlusIcon, ScanIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 6;
/** Names are drawn beside every node once there is room for them. */
const LABEL_ZOOM = 2.2;
const LABEL_FEW = 24;

const MARK_FILL: Record<TareMemoryMapMark, string> = {
  active: "fill-primary",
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

interface View {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

const HOME: View = { x: 0, y: 0, k: 1 };

function LegendItem({
  swatch,
  children,
}: {
  readonly swatch: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <span className="flex items-center gap-1.5">
      {swatch}
      {children}
    </span>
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

/**
 * tare's memory drawn as hubs and what sits around them. The picture is laid out once by
 * `tareMemoryMap`; nothing here animates, and panning or zooming only moves one transform.
 */
export function MemoryMap({
  map,
  selectedKey,
  onSelect,
}: {
  readonly map: TareMemoryMap;
  readonly selectedKey: string | null;
  readonly onSelect: (key: string) => void;
}) {
  const gt = useGT();
  const [view, setView] = useState<View>(HOME);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const at = new Map<string, { x: number; y: number }>([
    ...map.hubs.map((hub) => [hub.key, hub] as const),
    ...map.nodes.map((node) => [node.key, node] as const),
  ]);
  const labelled = view.k >= LABEL_ZOOM || map.nodes.length <= LABEL_FEW;

  /** Screen pixels to the drawing's own units, which `preserveAspectRatio` scales to fit. */
  const unitsPerPixel = () => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return 1;
    return Math.max(map.width / box.width, map.height / box.height);
  };
  const zoomBy = (factor: number, origin?: { x: number; y: number }) =>
    setView((current) => {
      const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, current.k * factor));
      const cx = origin?.x ?? map.width / 2;
      const cy = origin?.y ?? map.height / 2;
      // Keep the point under the pointer (or the middle) where it is.
      return {
        k,
        x: cx - ((cx - current.x) / current.k) * k,
        y: cy - ((cy - current.y) / current.k) * k,
      };
    });
  const pointIn = (clientX: number, clientY: number) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return undefined;
    const scale = unitsPerPixel();
    return {
      x: (clientX - box.left - box.width / 2) * scale + map.width / 2,
      y: (clientY - box.top - box.height / 2) * scale + map.height / 2,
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
    const scale = unitsPerPixel();
    drag.current = { x: event.clientX, y: event.clientY, moved: true };
    setView((current) => ({ ...current, x: current.x + dx * scale, y: current.y + dy * scale }));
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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <LegendItem swatch={dot("active")}>
          <T context="map legend, a memory entry in force">In force</T>
        </LegendItem>
        <LegendItem swatch={dot("needs-a-look")}>
          <T context="map legend, proposed or disputed">Waiting on you</T>
        </LegendItem>
        <LegendItem swatch={dot("due")}>
          <T context="map legend, due for review or its files changed">Due or out of date</T>
        </LegendItem>
        <LegendItem swatch={dot("archived")}>
          <T context="map legend, archived or replaced">Archived or replaced</T>
        </LegendItem>
        <LegendItem swatch={line("link")}>
          <T context="map legend, one entry links to another">Linked</T>
        </LegendItem>
        <LegendItem swatch={line("suggested")}>
          <T context="map legend, a link tare suggests">Suggested link</T>
        </LegendItem>
        <span>
          <T>Bigger means used more.</T>
        </span>
        <div className="ml-auto flex items-center gap-1">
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
                  strokeWidth={1 / view.k}
                />
                <text
                  x={hub.x}
                  y={hub.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={hub.kind === "tool" ? 10 : 12}
                  className={cn(
                    "pointer-events-none font-medium",
                    hub.kind === "tool" ? "fill-muted-foreground" : "fill-foreground",
                  )}
                >
                  {hub.kind === "everywhere"
                    ? gt({ context: "applies in every project" })`Everywhere`
                    : hub.name}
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
                  strokeWidth={(edge.kind === "also-in" ? 0.75 : 1.5) / Math.sqrt(view.k)}
                  strokeDasharray={
                    edge.kind === "suggested" ? "4 4" : edge.kind === "also-in" ? "1 4" : undefined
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
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={node.r}
                    strokeWidth={selected ? 2.5 / Math.sqrt(view.k) : 0}
                    className={cn(MARK_FILL[node.mark], "stroke-foreground")}
                  />
                  {selected || labelled ? (
                    <text
                      x={node.x + node.r + 3}
                      y={node.y}
                      dominantBaseline="central"
                      fontSize={(selected ? 12 : 10) / view.k}
                      className={cn(
                        "pointer-events-none",
                        selected ? "fill-foreground font-medium" : "fill-muted-foreground",
                      )}
                    >
                      {node.label}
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
