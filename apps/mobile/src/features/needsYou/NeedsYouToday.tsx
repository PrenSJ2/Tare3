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
import { useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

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
    <View className="flex-row flex-wrap gap-2 px-5 pt-3">
      {LISTS.map((list) => (
        <Chip
          key={list}
          label={labels[list]}
          selected={props.shown === list}
          disabled={props.counts[list] === 0}
          onPress={() => props.onPick(props.shown === list ? null : list)}
        />
      ))}
    </View>
  );
}

function Heading(props: { readonly children: string }) {
  return (
    <Text className="px-5 pb-1 pt-5 font-t3-medium text-xs uppercase tracking-[1.1px] text-foreground-muted">
      {props.children}
    </Text>
  );
}

function Row(props: { readonly row: WorkingNowRow | DoneTodayRow; readonly children: ReactNode }) {
  const selectDetail = useSelectWorkspaceDetail();
  return (
    <Pressable
      accessibilityRole="button"
      className="gap-0.5 border-b border-border-subtle px-5 py-3 active:opacity-70"
      onPress={() =>
        selectDetail({
          name: "Thread",
          params: {
            environmentId: String(props.row.thread.environmentId),
            threadId: String(props.row.thread.threadId),
          },
        })
      }
    >
      <View className="flex-row items-baseline gap-2">
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 font-t3-medium text-xs text-foreground-muted"
        >
          {props.row.projectTitle ?? ""}
        </Text>
        <Text className="text-xs text-foreground-muted">{props.children}</Text>
      </View>
      <Text numberOfLines={2} className="text-base leading-snug text-foreground">
        {props.row.title}
      </Text>
    </Pressable>
  );
}

export function NeedsYouTodaySections(props: {
  readonly today: NeedsYouToday;
  readonly shown: NeedsYouList | null;
}) {
  const m = useMessages();
  const { working, done, doneCount } = props.today;
  const more = doneCount - done.length;
  return (
    <>
      {working.length > 0 && (props.shown === null || props.shown === "working") ? (
        <>
          <Heading>{m(WORKING_NOW_HEADING)}</Heading>
          {working.map((row) => (
            <Row key={row.key} row={row}>
              {row.since === null ? null : <RelativeTime timestamp={row.since} />}
            </Row>
          ))}
        </>
      ) : null}
      {done.length > 0 && (props.shown === null || props.shown === "done") ? (
        <>
          <Heading>{m(DONE_TODAY_HEADING)}</Heading>
          {done.map((row) => (
            <Row key={row.key} row={row}>
              {doneTodayOutcomeLabel(row.outcome, m)} · <RelativeTime timestamp={row.at} />
            </Row>
          ))}
          {more > 0 ? (
            <Text className="px-5 py-3 text-sm text-foreground-muted">
              {doneTodayMoreLabel(more, m)}
            </Text>
          ) : null}
        </>
      ) : null}
    </>
  );
}
