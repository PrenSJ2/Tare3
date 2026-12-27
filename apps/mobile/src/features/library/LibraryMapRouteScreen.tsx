import { useAtomValue } from "@effect/atom-react";
import { tareMemoryRows, type TareMemoryRow } from "@t3tools/client-runtime/state/tare-library";
import {
  searchTareMemoryRows,
  tareMemoryStaleByName,
} from "@t3tools/client-runtime/state/tare-memory";
import type {
  TareMemoryMark,
  TareMemoryRecency,
} from "@t3tools/client-runtime/state/tare-memory-activity";
import {
  TARE_MEMORY_MAP_HOME,
  TARE_MEMORY_MAP_ZOOM_MAX,
  TARE_MEMORY_MAP_ZOOM_MIN,
  tareMemoryMap,
  tareMemoryMapAround,
  tareMemoryMapDetail,
  tareMemoryMapDetailShown,
  tareMemoryMapDotScale,
  tareMemoryMapFit,
  tareMemoryMapHit,
  tareMemoryMapInView,
  tareMemoryMapSummaryLine,
  type TareMemoryMapEdge,
  type TareMemoryMapMark,
  type TareMemoryMapPane,
} from "@t3tools/client-runtime/state/tare-memory-map";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { T, useGT } from "gt-react-native";
import { useEffectEvent, useState, type ReactNode } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedProps, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  G,
  Line,
  Rect,
  Text as SvgText,
  TSpan,
} from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { useContentTopInset } from "../../components/ui/useBarInset";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { useEnvironmentQuery } from "../../state/query";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { tareMemoryEnvironment } from "../../state/tareMemory";
import { useMemoryRowLine, type LibraryEnvironmentParams } from "./libraryPresentation";

/** On screen, whatever the zoom: a hub's name big enough to read. */
const HUB_LABEL_PX = 12;
const CARD_WIDTH = 240;
const CARD_HEIGHT = 58;
/** How far from a dot a finger may land and still choose it, in screen points. */
const TAP_REACH = 22;
const PAN_MIN_DISTANCE = 4;
/** The zoom a pinch covers before the map is drawn again, so what is written keeps its size. */
const REDRAW_STEP = Math.log(1.15);
const RING_WIDTH: Record<TareMemoryRecency, number> = { now: 1.75, recent: 1 };
const RING_OPACITY: Record<TareMemoryRecency, number> = { now: 1, recent: 0.35 };
const writeDash = (scale: number) => `${2.5 * scale} ${2 * scale}`;

/** How far the drawing is moved, in screen points from the canvas's middle, and its zoom. */
type Moved = { readonly x: number; readonly y: number; readonly k: number };
const UNMOVED: Moved = { x: 0, y: 0, k: 1 };

// The native group takes its transform as a matrix, which is the prop the UI thread can write.
const MovedGroup = Animated.createAnimatedComponent(G<{ readonly matrix?: number[] }>);

interface Ink {
  readonly color: string;
  readonly opacity: number;
}

function useColor(className: string) {
  return String(useResolveClassNames(className).color ?? "transparent");
}

/** The theme's colours for what is drawn rather than styled. */
function usePalette() {
  const foreground = useColor("text-foreground");
  const muted = useColor("text-foreground-muted");
  const waiting = useColor("text-adaptive-sky-600-400");
  const due = useColor("text-warning-foreground");
  const mark: Record<TareMemoryMapMark, Ink> = {
    active: { color: useColor("text-adaptive-emerald-600-400"), opacity: 1 },
    "needs-a-look": { color: waiting, opacity: 1 },
    due: { color: due, opacity: 1 },
    archived: { color: muted, opacity: 0.4 },
  };
  const edge: Record<TareMemoryMapEdge["kind"], Ink> = {
    link: { color: foreground, opacity: 0.45 },
    replaced: { color: due, opacity: 0.7 },
    suggested: { color: waiting, opacity: 0.7 },
    "also-in": { color: muted, opacity: 0.35 },
  };
  return {
    foreground,
    muted,
    mark,
    edge,
    border: String(useResolveClassNames("bg-border").backgroundColor ?? "transparent"),
    screen: String(useResolveClassNames("bg-screen").backgroundColor ?? "transparent"),
    card: String(useResolveClassNames("bg-card").backgroundColor ?? "transparent"),
  };
}

type Palette = ReturnType<typeof usePalette>;

function LegendItem(props: {
  readonly swatch: ReactNode;
  /** The longer account of a short legend word, read out in its place. */
  readonly title?: string;
  readonly children: ReactNode;
}) {
  return (
    <View
      accessible
      {...(props.title === undefined ? {} : { accessibilityLabel: props.title })}
      className="flex-row items-center gap-1.5"
    >
      {props.swatch}
      <Text className="text-xs text-foreground-muted">{props.children}</Text>
    </View>
  );
}

function Legend({ palette }: { readonly palette: Palette }) {
  const gt = useGT();
  const dot = (mark: TareMemoryMapMark) => (
    <Svg width={10} height={10} viewBox="0 0 10 10">
      <Circle
        cx={5}
        cy={5}
        r={5}
        fill={palette.mark[mark].color}
        fillOpacity={palette.mark[mark].opacity}
      />
    </Svg>
  );
  const line = (kind: TareMemoryMapEdge["kind"]) => (
    <Svg width={18} height={6} viewBox="0 0 18 6">
      <Line
        x1={0}
        y1={3}
        x2={18}
        y2={3}
        strokeWidth={1.5}
        stroke={palette.edge[kind].color}
        strokeOpacity={palette.edge[kind].opacity}
        {...(kind === "suggested" ? { strokeDasharray: "3 3" } : {})}
      />
    </Svg>
  );
  const ring = (written: boolean) => (
    <Svg width={12} height={12} viewBox="0 0 12 12">
      <Circle
        cx={6}
        cy={6}
        r={4.75}
        fill="none"
        strokeWidth={1.5}
        stroke={palette.foreground}
        {...(written ? { strokeDasharray: writeDash(1) } : {})}
      />
    </Svg>
  );
  return (
    <View className="flex-row flex-wrap gap-x-3 gap-y-1 px-5 py-2">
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
      <LegendItem swatch={ring(true)} title={gt`Saved or edited lately. A fainter ring is older.`}>
        <T context="map legend, a ring round an entry that was saved or edited lately">
          Saved lately
        </T>
      </LegendItem>
    </View>
  );
}

/**
 * tare's memory drawn as hubs and what sits around them, laid out by `tareMemoryMap` for the room
 * it is drawn in. A pinch or drag moves one transform on the UI thread; the drawing itself is made
 * again only when the fingers lift or the zoom has changed enough to change what is written.
 */
function MemoryMap(props: {
  readonly environmentId: EnvironmentId;
  readonly rows: ReadonlyArray<TareMemoryRow>;
  readonly titles: TareProjectTitles | undefined;
  /** The names of entries whose files have changed since they were saved. */
  readonly stale: ReadonlySet<string>;
  readonly marks: ReadonlyMap<string, TareMemoryMark>;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const rowLine = useMemoryRowLine(props.titles);
  const [picked, setPicked] = useState<string | null>(null);
  const [around, setAround] = useState(false);
  const [pane, setPane] = useState<TareMemoryMapPane | null>(null);
  const [drawn, setDrawn] = useState({ moved: UNMOVED, detail: TARE_MEMORY_MAP_HOME.detail });
  const live = useSharedValue(UNMOVED);
  const size = useSharedValue({ width: 0, height: 0 });
  const drawnZoom = useSharedValue(1);
  const pinching = useSharedValue(false);
  const pinchStart = useSharedValue({ moved: UNMOVED, x: 0, y: 0, scale: 1, pointers: 0 });
  const panStart = useSharedValue({ moved: UNMOVED, x: 0, y: 0 });

  const selected = props.rows.find((row) => row.key === picked) ?? props.rows[0] ?? null;
  const selectedKey = selected?.key ?? null;
  const whole =
    pane === null ? null : tareMemoryMap(props.rows, props.stale, props.marks, pane, props.titles);
  const linked =
    whole === null || selectedKey === null ? null : tareMemoryMapAround(whole, selectedKey);
  const ringed = around && linked !== null;
  const map = ringed ? linked : whole;

  const fit = map === null ? 1 : tareMemoryMapFit(map, pane);
  const midX = (map?.width ?? 0) / 2;
  const midY = (map?.height ?? 0) / 2;
  const transform = useAnimatedProps(() => {
    const { x, y, k } = live.get();
    return { matrix: [k, 0, 0, k, midX * (1 - k) + x * fit, midY * (1 - k) + y * fit] };
  });

  const draw = useEffectEvent((moved: Moved) =>
    setDrawn((held) =>
      held.moved.k === moved.k && held.moved.x === moved.x && held.moved.y === moved.y
        ? held
        : { moved, detail: tareMemoryMapDetail(moved.k, held.detail) },
    ),
  );
  const choose = useEffectEvent((x: number, y: number, zoom: number) => {
    if (map === null) return;
    const at = { x: x * fit + midX, y: y * fit + midY };
    const key = tareMemoryMapHit(map, at, (TAP_REACH * fit) / zoom);
    if (key !== null) setPicked(key);
  });
  // Built once: a touch is read from the canvas's middle in screen points, so nothing here
  // depends on the drawing, and the worklets read what changes from shared values.
  const [gesture] = useState(() => {
    const pinch = Gesture.Pinch()
      .onStart((event) => {
        const frame = size.get();
        pinching.set(true);
        pinchStart.set({
          moved: live.get(),
          x: event.focalX - frame.width / 2,
          y: event.focalY - frame.height / 2,
          scale: event.scale,
          pointers: event.numberOfPointers,
        });
      })
      .onUpdate((event) => {
        const frame = size.get();
        const start = pinchStart.get();
        const x = event.focalX - frame.width / 2;
        const y = event.focalY - frame.height / 2;
        if (event.numberOfPointers !== start.pointers) {
          // A lifted or added finger jumps the focal point; continue from here instead.
          pinchStart.set({
            moved: live.get(),
            x,
            y,
            scale: event.scale,
            pointers: event.numberOfPointers,
          });
          return;
        }
        const k = Math.min(
          TARE_MEMORY_MAP_ZOOM_MAX,
          Math.max(TARE_MEMORY_MAP_ZOOM_MIN, (start.moved.k * event.scale) / start.scale),
        );
        // Keep what started under the fingers under them.
        const next = {
          k,
          x: x - ((start.x - start.moved.x) / start.moved.k) * k,
          y: y - ((start.y - start.moved.y) / start.moved.k) * k,
        };
        live.set(next);
        if (Math.abs(Math.log(k / drawnZoom.get())) < REDRAW_STEP) return;
        drawnZoom.set(k);
        runOnJS(draw)(next);
      })
      .onFinalize(() => {
        pinching.set(false);
        drawnZoom.set(live.get().k);
        runOnJS(draw)(live.get());
      });
    const pan = Gesture.Pan()
      .minDistance(PAN_MIN_DISTANCE)
      .onStart((event) => {
        panStart.set({ moved: live.get(), x: event.translationX, y: event.translationY });
      })
      .onUpdate((event) => {
        if (pinching.get()) {
          // The pinch owns the transform; resume panning from wherever it leaves it.
          panStart.set({ moved: live.get(), x: event.translationX, y: event.translationY });
          return;
        }
        const start = panStart.get();
        live.set({
          k: start.moved.k,
          x: start.moved.x + event.translationX - start.x,
          y: start.moved.y + event.translationY - start.y,
        });
      })
      .onFinalize(() => {
        runOnJS(draw)(live.get());
      });
    const tap = Gesture.Tap().onEnd((event, success) => {
      if (!success) return;
      const frame = size.get();
      const { x, y, k } = live.get();
      runOnJS(choose)((event.x - frame.width / 2 - x) / k, (event.y - frame.height / 2 - y) / k, k);
    });
    return Gesture.Simultaneous(pinch, pan, tap);
  });

  const home = () => {
    setAround(false);
    setDrawn({ moved: UNMOVED, detail: TARE_MEMORY_MAP_HOME.detail });
    live.set(UNMOVED);
    drawnZoom.set(1);
  };
  const card = (
    <View
      className="gap-3 border-t border-border-subtle bg-card px-5 pt-3"
      style={{ paddingBottom: insets.bottom + 12 }}
    >
      {selected === null ? null : (
        <>
          <View className="gap-1">
            <Text className="text-base text-foreground" numberOfLines={2}>
              {selected.kind === "entry" ? selected.entry.summary : selected.proposal.text}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={2}>
              {rowLine(selected)}
            </Text>
          </View>
          <View className="flex-row items-center gap-2">
            <Button
              tone="primary"
              size="compact"
              label={gt({ context: "button, opens the chosen memory entry" })`Open`}
              onPress={() =>
                navigation.dispatch(
                  StackActions.push("LibraryMemory", {
                    environmentId: props.environmentId,
                    item: selected.key,
                  }),
                )
              }
            />
            {linked === null || ringed ? null : (
              <Button
                tone="text"
                size="compact"
                label={gt`Show only what this links to`}
                onPress={() => {
                  home();
                  setAround(true);
                }}
              />
            )}
          </View>
        </>
      )}
    </View>
  );

  const canvas = (drawing: ReactNode) => (
    <View className="flex-1">
      <Legend palette={palette} />
      <View
        className="flex-1 overflow-hidden bg-subtle"
        onLayout={(event) => {
          const width = Math.round(event.nativeEvent.layout.width);
          const height = Math.round(event.nativeEvent.layout.height);
          if (width === 0 || height === 0) return;
          size.set({ width, height });
          setPane((held) =>
            held?.width === width && held.height === height ? held : { width, height },
          );
        }}
      >
        {drawing}
      </View>
      {card}
    </View>
  );
  if (pane === null || map === null) return canvas(null);

  // The same move in the drawing's own units, about its top left as it is drawn.
  const view = {
    k: drawn.moved.k,
    x: midX * (1 - drawn.moved.k) + drawn.moved.x * fit,
    y: midY * (1 - drawn.moved.k) + drawn.moved.y * fit,
    detail: drawn.detail,
  };
  /** A screen point in the units drawn inside the zoomed group. */
  const px = fit / view.k;
  const detail = tareMemoryMapDetailShown(map, view.detail);
  const at = new Map<string, { readonly x: number; readonly y: number }>([
    ...map.hubs.map((hub) => [hub.key, hub] as const),
    ...map.nodes.map((node) => [node.key, node] as const),
  ]);
  const atHome = drawn.moved.k === 1 && drawn.moved.x === 0 && drawn.moved.y === 0;

  return canvas(
    <>
      <GestureDetector gesture={gesture}>
        <View className="flex-1" collapsable={false}>
          <Svg
            width={pane.width}
            height={pane.height}
            viewBox={`0 0 ${map.width} ${map.height}`}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Defs>
              <ClipPath id="memory-map-card">
                <Rect width={CARD_WIDTH} height={CARD_HEIGHT} rx={6} />
              </ClipPath>
            </Defs>
            <MovedGroup
              animatedProps={transform}
              transform={`translate(${view.x} ${view.y}) scale(${view.k})`}
            >
              {map.hubs.map((hub) => (
                <G key={hub.key}>
                  <Circle
                    cx={hub.x}
                    cy={hub.y}
                    r={hub.r}
                    fill={palette.screen}
                    fillOpacity={0.6}
                    stroke={palette.border}
                    strokeWidth={px}
                  />
                  <SvgText
                    x={hub.x}
                    y={hub.y - hub.r - (6 * fit) / view.k ** 0.8}
                    textAnchor="middle"
                    fontSize={(HUB_LABEL_PX * fit) / view.k ** 0.8}
                    fontWeight="500"
                    fill={hub.kind === "tool" ? palette.muted : palette.foreground}
                  >
                    {hub.kind === "everywhere"
                      ? gt({ context: "applies in every project" })`Everywhere`
                      : hub.label}
                  </SvgText>
                </G>
              ))}
              {map.edges.map((edge) => {
                const from = at.get(edge.from);
                const to = at.get(edge.to);
                if (!from || !to) return null;
                return (
                  // Keyed by kind: react-native-svg keeps a dash pattern once the prop is removed.
                  <Line
                    key={`${edge.kind}:${edge.key}`}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    stroke={palette.edge[edge.kind].color}
                    strokeOpacity={palette.edge[edge.kind].opacity}
                    strokeWidth={((edge.kind === "also-in" ? 0.75 : 1.5) * fit) / view.k ** 0.8}
                    {...(edge.kind === "suggested"
                      ? { strokeDasharray: `${4 * fit} ${4 * fit}` }
                      : edge.kind === "also-in"
                        ? { strokeDasharray: `${fit} ${4 * fit}` }
                        : {})}
                  />
                );
              })}
              {map.nodes.map((node) => {
                const chosen = node.key === selectedKey;
                const shrink = tareMemoryMapDotScale(node.r, view.k, px);
                const r = node.r * shrink;
                const read = node.activity?.read ?? null;
                const saved = node.activity?.written ?? null;
                // What is written is only drawn for what is on screen.
                const written =
                  chosen || (detail >= 1 && (detail === 1 || tareMemoryMapInView(map, view, node)));
                // Around one entry, names are written away from the middle so they do not cross it.
                const above = ringed && chosen;
                const leftward = ringed && !chosen && node.x < map.width / 2 - 1;
                const textX = above ? node.x : leftward ? node.x - r - 3 * px : node.x + r + 3 * px;
                return (
                  <G key={node.key}>
                    {read ? (
                      <Circle
                        cx={node.x}
                        cy={node.y}
                        r={r + 2.5 * shrink}
                        fill="none"
                        stroke={palette.foreground}
                        strokeOpacity={RING_OPACITY[read]}
                        strokeWidth={RING_WIDTH[read] * shrink}
                      />
                    ) : null}
                    {saved ? (
                      <Circle
                        cx={node.x}
                        cy={node.y}
                        r={r + (read ? 5 : 2.5) * shrink}
                        fill="none"
                        stroke={palette.foreground}
                        strokeOpacity={RING_OPACITY[saved]}
                        strokeWidth={RING_WIDTH[saved] * shrink}
                        strokeDasharray={writeDash(shrink)}
                      />
                    ) : null}
                    <Circle
                      cx={node.x}
                      cy={node.y}
                      r={r}
                      fill={palette.mark[node.mark].color}
                      fillOpacity={palette.mark[node.mark].opacity}
                      stroke={palette.foreground}
                      strokeWidth={chosen ? 2.5 * px : 0}
                    />
                    {written && detail === 3 ? (
                      <G
                        transform={`translate(${node.x + r + 4 * px} ${node.y - (CARD_HEIGHT / 2) * px}) scale(${px})`}
                        clipPath="url(#memory-map-card)"
                      >
                        <Rect
                          width={CARD_WIDTH}
                          height={CARD_HEIGHT}
                          rx={6}
                          fill={palette.card}
                          stroke={chosen ? palette.foreground : palette.border}
                        />
                        <SvgText
                          x={8}
                          y={18}
                          fontSize={12}
                          fontWeight="500"
                          fill={palette.foreground}
                        >
                          {node.name}
                        </SvgText>
                        <SvgText x={8} y={34} fontSize={11} fill={palette.muted}>
                          {tareMemoryMapSummaryLine(node)}
                        </SvgText>
                        <SvgText x={8} y={49} fontSize={11} fill={palette.muted} fillOpacity={0.8}>
                          {gt`Used: ${{ used: node.used }} · Links: ${{ links: node.links }}`}
                        </SvgText>
                      </G>
                    ) : written ? (
                      <SvgText
                        x={textX}
                        y={above ? node.y - r - (detail === 2 ? 20 : 6) * px : node.y}
                        textAnchor={above ? "middle" : leftward ? "end" : "start"}
                        alignmentBaseline={above || detail === 2 ? "baseline" : "central"}
                        fontSize={(chosen ? 13 : 12) * px}
                        fontWeight={chosen ? "500" : "400"}
                        fill={chosen ? palette.foreground : palette.muted}
                      >
                        {detail === 2 ? node.name : node.label}
                        {detail === 2 ? (
                          <TSpan
                            x={textX}
                            dy={14 * px}
                            fontSize={11 * px}
                            fontWeight="400"
                            fill={palette.muted}
                            fillOpacity={0.8}
                          >
                            {tareMemoryMapSummaryLine(node)}
                          </TSpan>
                        ) : null}
                      </SvgText>
                    ) : null}
                  </G>
                );
              })}
            </MovedGroup>
          </Svg>
        </View>
      </GestureDetector>
      {ringed || !atHome ? (
        <View className="absolute right-3 top-3">
          <Button size="compact" label={gt`Show the whole map`} onPress={home} />
        </View>
      ) : null}
    </>,
  );
}

/** The memory on one machine as a picture: projects and tools, what they hold, and what links. */
export function LibraryMapRouteScreen({ route }: StaticScreenProps<LibraryEnvironmentParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const navigation = useNavigation();
  const contentTopInset = useContentTopInset();
  const memory = useEnvironmentQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const stale = tareMemoryStaleByName(
    useEnvironmentQuery(tareMemoryEnvironment.stale({ environmentId, input: {} })).data?.entries ??
      null,
  );
  const marks = useAtomValue(tareLibraryEnvironment.memoryMarks(environmentId));
  const rows =
    memory.data === null
      ? []
      : searchTareMemoryRows({
          rows: tareMemoryRows(memory.data),
          view: { kind: "all" },
          query: "",
          stale,
          recalled: null,
        });
  return (
    <View className="flex-1 bg-screen" style={{ paddingTop: contentTopInset }}>
      <AppBar
        title={gt({ context: "view switch, memory drawn as hubs and links" })`Map`}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {memory.data === null ? (
        <EmptyState
          variant="plain"
          title={
            memory.error === null ? gt`Reading tare's memory…` : gt`Could not read tare's memory`
          }
          detail={memory.error ?? gt`One moment.`}
          {...(memory.error === null ? {} : { actionLabel: gt`Retry`, onAction: memory.refresh })}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`Nothing in memory yet`}
          detail={gt`What tare learns from your sessions, and what it proposes to keep, shows up here.`}
        />
      ) : (
        <MemoryMap
          environmentId={environmentId}
          rows={rows}
          titles={memory.data.projectTitles}
          stale={new Set(stale.keys())}
          marks={marks}
        />
      )}
    </View>
  );
}
