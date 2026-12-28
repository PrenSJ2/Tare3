import { useAtomValue } from "@effect/atom-react";
import {
  tareMemoryRowLine,
  tareMemoryRows,
  type TareMemoryRow,
} from "@t3tools/client-runtime/state/tare-library";
import {
  searchTareMemoryRows,
  tareMemoryStaleByName,
} from "@t3tools/client-runtime/state/tare-memory";
import type { TareMemoryMark } from "@t3tools/client-runtime/state/tare-memory-activity";
import {
  TARE_MEMORY_MAP_HOME,
  TARE_MEMORY_MAP_ZOOM_MAX,
  TARE_MEMORY_MAP_ZOOM_MIN,
  tareMemoryMap,
  tareMemoryMapAround,
  tareMemoryMapDetail,
  tareMemoryMapFit,
  tareMemoryMapHit,
  type TareMemoryMapPane,
} from "@t3tools/client-runtime/state/tare-memory-map";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import { msg } from "gt-i18n";
import { useRef, useState } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { tareLibraryEnvironment, tareMemoryEnvironment } from "../../state/tareLibrary.ts";
import { useBottomInset } from "../../ui/bottomInsets.ts";
import { Button } from "../../ui/Button.tsx";
import { type MemoryMapHandle, MemoryMapView } from "../../ui/MemoryMapView.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { useLibraryQuery } from "./LibraryUI.tsx";
import {
  memoryMapLegend,
  type MemoryMapMoved,
  type MemoryMapPalette,
  memoryMapPalette,
  memoryMapScene,
} from "./memoryMapScene.ts";

/** How far from a dot a finger may land and still choose it, in screen points. */
const TAP_REACH = 22;
const UNMOVED: MemoryMapMoved = { x: 0, y: 0, k: 1 };
const FILL = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;

function LegendItem(props: {
  readonly scene: string;
  readonly width: number;
  readonly height: number;
  readonly label: string;
}) {
  const theme = useTheme();
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <MemoryMapView
        sceneJson={props.scene}
        isUserInteractionEnabled={false}
        layout={{ width: props.width, height: props.height }}
      />
      <Text fontSize={12} color={theme.muted}>
        {props.label}
      </Text>
    </View>
  );
}

function Legend({ palette }: { readonly palette: MemoryMapPalette }) {
  const m = useMessages();
  const dot = { width: 10, height: 10 };
  const line = { width: 18, height: 6 };
  const ring = { width: 12, height: 12 };
  return (
    <View
      layout={{
        flexDirection: "row",
        flexWrap: "wrap",
        columnGap: 12,
        rowGap: 4,
        paddingLeft: 20,
        paddingRight: 20,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <LegendItem
        {...dot}
        scene={memoryMapLegend.dot(palette, "active")}
        label={m(msg({ context: "map legend, a memory entry in force" })`In force`)}
      />
      <LegendItem
        {...dot}
        scene={memoryMapLegend.dot(palette, "needs-a-look")}
        label={m(
          msg({
            context: "map legend, short: proposed or disputed, waiting on the developer",
          })`Waiting`,
        )}
      />
      <LegendItem
        {...dot}
        scene={memoryMapLegend.dot(palette, "due")}
        label={m(msg({ context: "map legend, short: due for review or out of date" })`Due`)}
      />
      <LegendItem
        {...dot}
        scene={memoryMapLegend.dot(palette, "archived")}
        label={m(msg({ context: "map legend, short: archived or replaced" })`Archived`)}
      />
      <LegendItem
        {...line}
        scene={memoryMapLegend.line(palette, "link")}
        label={m(msg({ context: "map legend, one entry links to another" })`Linked`)}
      />
      <LegendItem
        {...line}
        scene={memoryMapLegend.line(palette, "suggested")}
        label={m(msg({ context: "map legend, short: a link tare suggests" })`Suggested`)}
      />
      <LegendItem
        {...ring}
        scene={memoryMapLegend.ring(palette, false)}
        label={m(
          msg({
            context: "map legend, a ring round an entry a conversation was given lately",
          })`Read lately`,
        )}
      />
      <LegendItem
        {...ring}
        scene={memoryMapLegend.ring(palette, true)}
        label={m(
          msg({
            context: "map legend, a ring round an entry that was saved or edited lately",
          })`Saved lately`,
        )}
      />
    </View>
  );
}

/**
 * tare's memory drawn as hubs and what sits around them, laid out by `tareMemoryMap` for the room
 * it is drawn in. The native view moves the drawing under the fingers; it is drawn again only when
 * they lift or the zoom has changed enough to change what is written.
 */
function MemoryMap(props: {
  readonly environmentId: EnvironmentId;
  readonly rows: ReadonlyArray<TareMemoryRow>;
  readonly titles: TareProjectTitles | undefined;
  /** The names of entries whose files have changed since they were saved. */
  readonly stale: ReadonlySet<string>;
  readonly marks: ReadonlyMap<string, TareMemoryMark>;
}) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const bottomInset = useBottomInset();
  const palette = memoryMapPalette(theme);
  const handle = useRef<MemoryMapHandle | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [around, setAround] = useState(false);
  const [pane, setPane] = useState<TareMemoryMapPane | null>(null);
  const [drawn, setDrawn] = useState({ moved: UNMOVED, detail: TARE_MEMORY_MAP_HOME.detail });

  const selected = props.rows.find((row) => row.key === picked) ?? props.rows[0] ?? null;
  const selectedKey = selected?.key ?? null;
  const whole =
    pane === null ? null : tareMemoryMap(props.rows, props.stale, props.marks, pane, props.titles);
  const linked =
    whole === null || selectedKey === null ? null : tareMemoryMapAround(whole, selectedKey);
  const ringed = around && linked !== null;
  const map = ringed ? linked : whole;
  const fit = map === null ? 1 : tareMemoryMapFit(map, pane);
  const atHome = drawn.moved.k === 1 && drawn.moved.x === 0 && drawn.moved.y === 0;

  const home = () => {
    setAround(false);
    setDrawn({ moved: UNMOVED, detail: TARE_MEMORY_MAP_HOME.detail });
    handle.current?.moveTo(UNMOVED.x, UNMOVED.y, UNMOVED.k);
  };

  return (
    <View layout={{ flex: 1 }}>
      <Legend palette={palette} />
      <View layout={{ flex: 1 }} style={{ background: theme.subtle }}>
        <MemoryMapView
          layout={FILL}
          handle={handle}
          minZoom={TARE_MEMORY_MAP_ZOOM_MIN}
          maxZoom={TARE_MEMORY_MAP_ZOOM_MAX}
          sceneJson={
            map === null
              ? ""
              : memoryMapScene({
                  map,
                  fit,
                  moved: drawn.moved,
                  detail: drawn.detail,
                  selectedKey,
                  ringed,
                  palette,
                  everywhere: m(msg({ context: "applies in every project" })`Everywhere`),
                  useLine: (node) =>
                    m(msg`Used: ${{ used: node.used }} · Links: ${{ links: node.links }}`),
                })
          }
          onResize={(width, height) =>
            setPane((held) =>
              held?.width === width && held.height === height ? held : { width, height },
            )
          }
          onMove={(x, y, k) =>
            setDrawn((held) =>
              held.moved.k === k && held.moved.x === x && held.moved.y === y
                ? held
                : { moved: { x, y, k }, detail: tareMemoryMapDetail(k, held.detail) },
            )
          }
          onTap={(x, y, k) => {
            if (map === null) return;
            const key = tareMemoryMapHit(
              map,
              { x: x * fit + map.width / 2, y: y * fit + map.height / 2 },
              (TAP_REACH * fit) / k,
            );
            if (key !== null) setPicked(key);
          }}
        />
        {ringed || !atHome ? (
          <View layout={{ position: "absolute", right: 12, top: 12 }}>
            <Button compact label={m(msg("Show the whole map"))} onPress={home} />
          </View>
        ) : null}
      </View>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
      <View
        layout={{
          gap: 12,
          paddingLeft: 20,
          paddingRight: 20,
          paddingTop: 12,
          paddingBottom: bottomInset + 12,
        }}
        style={{ background: theme.card }}
      >
        {selected === null ? null : (
          <>
            <View layout={{ gap: 4 }}>
              <Text fontSize={16} color={theme.foreground} numberOfLines={2}>
                {selected.kind === "entry" ? selected.entry.summary : selected.proposal.text}
              </Text>
              <Text fontSize={12} color={theme.muted} numberOfLines={2}>
                {tareMemoryRowLine(selected, m, locale, props.titles)}
              </Text>
            </View>
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Button
                compact
                tone="primary"
                label={m(msg({ context: "button, opens the chosen memory entry" })`Open`)}
                onPress={() =>
                  navigation.push("LibraryMemory", {
                    environmentId: props.environmentId,
                    item: selected.key,
                  })
                }
              />
              {linked === null || ringed ? null : (
                <Button
                  compact
                  tone="text"
                  label={m(msg("Show only what this links to"))}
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
    </View>
  );
}

/** apps/mobile's LibraryMapRouteScreen: one machine's memory as a picture of what links to what. */
export function LibraryMapScreen() {
  const theme = useTheme();
  const m = useMessages();
  const insets = useSafeArea("top", "left", "right");
  const { environmentId } = useRoute().params as DetailRoutes["LibraryMap"];
  const memory = useLibraryQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const stale = tareMemoryStaleByName(
    useLibraryQuery(tareMemoryEnvironment.stale({ environmentId, input: {} })).data?.entries ??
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
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: m(msg({ context: "view switch, memory drawn as hubs and links" })`Map`) }}
      />
      {memory.data === null ? (
        <ListMessage
          icon="brain"
          title={
            memory.error === null
              ? m(msg("Reading tare's memory…"))
              : m(msg("Could not read tare's memory"))
          }
          detail={memory.error ?? m(msg("One moment."))}
          {...(memory.error === null
            ? {}
            : { actionLabel: m(msg("Retry")), onAction: memory.refresh })}
        />
      ) : rows.length === 0 ? (
        <ListMessage
          icon="brain"
          title={m(msg("Nothing in memory yet"))}
          detail={m(
            msg(
              "What tare learns from your sessions, and what it proposes to keep, shows up here.",
            ),
          )}
        />
      ) : (
        // A fixed page, so it clears the navigation bar itself.
        <View
          layout={{
            flex: 1,
            paddingTop: insets.top,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          }}
        >
          <MemoryMap
            environmentId={environmentId}
            rows={rows}
            titles={memory.data.projectTitles}
            stale={new Set(stale.keys())}
            marks={marks}
          />
        </View>
      )}
    </View>
  );
}
