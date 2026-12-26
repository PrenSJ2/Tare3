import { minuteTick } from "@t3tools/client-runtime/clock";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import {
  DONE_TODAY_HEADING,
  doneTodayMoreLabel,
  doneTodayOutcomeLabel,
  needsYouPillLabels,
  WORKING_NOW_HEADING,
  type DoneTodayRow,
  type NeedsYouList,
  type NeedsYouToday,
  type WorkingNowRow,
} from "@t3tools/client-runtime/state/needs-you-today";
import { useSyncExternalStore } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { ButtonChip } from "../../ui/MenuChips.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

const LISTS = ["waiting", "working", "done"] as const;

/** One glance: what waits on the developer, what is at work, what got done since midnight. */
export function NeedsYouPills(props: {
  readonly counts: Readonly<Record<NeedsYouList, number>>;
  readonly shown: NeedsYouList | null;
  readonly onPick: (list: NeedsYouList | null) => void;
}) {
  const m = useMessages();
  const labels = needsYouPillLabels(props.counts, m);
  return (
    <View
      layout={{
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 8,
        paddingLeft: 20,
        paddingRight: 20,
        paddingTop: 12,
      }}
    >
      {LISTS.map((list) => (
        <ButtonChip
          key={list}
          chip={{
            id: list,
            label: labels[list],
            plain: true,
            active: props.shown === list,
            disabled: props.counts[list] === 0,
            onPress: () => props.onPick(props.shown === list ? null : list),
          }}
        />
      ))}
    </View>
  );
}

function Heading(props: { readonly text: string }) {
  const theme = useTheme();
  return (
    <Text
      fontSize={12}
      fontWeight="medium"
      color={theme.muted}
      layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 4 }}
    >
      {props.text.toLocaleUpperCase()}
    </Text>
  );
}

function Row(props: {
  readonly row: WorkingNowRow | DoneTodayRow;
  readonly at: string | null;
  readonly outcome?: string;
}) {
  const theme = useTheme();
  const m = useMessages();
  // Steps once a minute, so a running row repaints no more often.
  useSyncExternalStore(minuteTick.subscribe, minuteTick.getSnapshot, minuteTick.getSnapshot);
  const elapsed = props.at === null ? "" : formatCompactRelativeTime(props.at, m);
  const meta = [props.outcome, elapsed].filter((piece) => piece).join(" · ");
  return (
    <View>
      <Pressable
        onPress={() =>
          openAppLink({
            kind: "thread",
            environmentId: props.row.thread.environmentId,
            threadId: props.row.thread.threadId,
          })
        }
        layout={{ gap: 2, paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 12 }}
      >
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            fontSize={12}
            fontWeight="medium"
            color={theme.muted}
            numberOfLines={1}
            iosRenderer="label"
            layout={{ flex: 1 }}
          >
            {props.row.projectTitle ?? ""}
          </Text>
          <Text fontSize={12} color={theme.muted}>
            {meta}
          </Text>
        </View>
        <Text fontSize={16} color={theme.foreground} numberOfLines={2}>
          {props.row.title}
        </Text>
      </Pressable>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
    </View>
  );
}

export function NeedsYouTodaySections(props: {
  readonly today: NeedsYouToday;
  readonly shown: NeedsYouList | null;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { working, done, doneCount } = props.today;
  const more = doneCount - done.length;
  return (
    <View>
      {working.length > 0 && (props.shown === null || props.shown === "working") ? (
        <View>
          <Heading text={m(WORKING_NOW_HEADING)} />
          {working.map((row) => (
            <Row key={row.key} row={row} at={row.since} />
          ))}
        </View>
      ) : null}
      {done.length > 0 && (props.shown === null || props.shown === "done") ? (
        <View>
          <Heading text={m(DONE_TODAY_HEADING)} />
          {done.map((row) => (
            <Row
              key={row.key}
              row={row}
              at={row.at}
              outcome={doneTodayOutcomeLabel(row.outcome, m)}
            />
          ))}
          {more > 0 ? (
            <Text
              fontSize={14}
              color={theme.muted}
              layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 12 }}
            >
              {doneTodayMoreLabel(more, m)}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
