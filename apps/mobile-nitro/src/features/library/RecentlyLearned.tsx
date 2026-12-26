import {
  TARE_RECENT_COLLAPSED,
  tareRecentAllProjects,
  tareRecentFeed,
  tareRecentKindLabel,
  tareRecentMoreLine,
  tareRecentRowLine,
  tareRecentTitle,
  tareRecentToggleLabel,
  tareRecentUndatedFrom,
  tareRecentUndatedLabel,
  tareRecentWaitingLabel,
  type TareRecentRow,
} from "@t3tools/client-runtime/state/tare-recent";
import { tareProjectLabel } from "@t3tools/client-runtime/state/tare-library";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareLesson, TareSkillDraftSummary } from "@t3tools/contracts/tare/learning";
import type { TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import { useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { tareLibraryEnvironment } from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { DetailText, FilterChips, useLibraryQuery } from "./LibraryUI.tsx";

const ALL_PROJECTS = "";
const ROW_LAYOUT = { gap: 4, paddingLeft: 20, paddingRight: 20, paddingTop: 8, paddingBottom: 8 };

function RecentRow(props: {
  readonly row: TareRecentRow;
  readonly titles: TareProjectTitles | undefined;
  /** Absent for a lesson or a skill draft, which is decided on this page, further down. */
  readonly onPress?: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { row } = props;
  const line = [
    tareRecentKindLabel(row.kind, m),
    tareRecentRowLine(row, m, undefined, locale, props.titles),
  ]
    .filter((piece) => piece !== "")
    .join(" · ");
  const waiting = tareRecentWaitingLabel(row, m);
  const content = [
    <Text key="text" fontSize={16} color={theme.foreground} numberOfLines={2}>
      {row.text}
    </Text>,
    <View key="line" layout={{ flexDirection: "row", gap: 8 }}>
      <Text fontSize={12} color={theme.muted} numberOfLines={1} layout={{ flexShrink: 1 }}>
        {line}
      </Text>
      {waiting === "" ? null : (
        <Text fontSize={12} color={theme.warningForeground}>
          {waiting}
        </Text>
      )}
    </View>,
  ];
  return (
    <View>
      {props.onPress === undefined ? (
        <View layout={ROW_LAYOUT}>{content}</View>
      ) : (
        <Pressable onPress={props.onPress} layout={ROW_LAYOUT}>
          {content}
        </Pressable>
      )}
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
    </View>
  );
}

/**
 * The newest things tare learned or proposed, over the Learning list. It reads the memory list
 * Needs you already keeps loaded, and the list shows without waiting for it.
 */
export function RecentlyLearned(props: {
  readonly environmentId: EnvironmentId;
  readonly lessons: ReadonlyArray<TareLesson>;
  readonly drafts: ReadonlyArray<TareSkillDraftSummary>;
}) {
  const { environmentId } = props;
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const [project, setProject] = useState(ALL_PROJECTS);
  const [expanded, setExpanded] = useState(false);
  const memory = useLibraryQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  if (memory.data === null) return null;
  const titles = memory.data.projectTitles;
  const feed = tareRecentFeed({
    memory: memory.data,
    lessons: props.lessons,
    drafts: props.drafts,
    project: project === ALL_PROJECTS ? null : project,
  });
  if (feed.rows.length === 0) return null;
  const rows = expanded ? feed.rows : feed.rows.slice(0, TARE_RECENT_COLLAPSED);
  const toggleLabel = tareRecentToggleLabel(feed, expanded, m);
  const moreLine = expanded ? tareRecentMoreLine(feed, m) : "";
  const undatedFrom = tareRecentUndatedFrom(feed.rows);
  return (
    <View>
      <View layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 4 }}>
        <Text fontSize={12} fontWeight="medium" color={theme.muted}>
          {tareRecentTitle(m).toLocaleUpperCase()}
        </Text>
      </View>
      {feed.projects.length === 0 ? null : (
        <View layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 8, paddingBottom: 8 }}>
          <FilterChips
            options={[
              { value: ALL_PROJECTS, label: tareRecentAllProjects(m) },
              ...feed.projects.map((name) => ({
                value: name,
                label: tareProjectLabel(name, titles).label,
              })),
            ]}
            selected={feed.project ?? ALL_PROJECTS}
            onSelect={setProject}
          />
        </View>
      )}
      {rows.flatMap((row, index) => [
        index === undatedFrom ? (
          <View
            key="undated"
            layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 16, paddingBottom: 4 }}
          >
            <DetailText tone="muted" text={tareRecentUndatedLabel(m)} />
          </View>
        ) : null,
        <RecentRow
          key={row.key}
          row={row}
          titles={titles}
          {...(row.target.page === "learning"
            ? {}
            : {
                onPress: () =>
                  navigation.push(row.target.page === "you" ? "LibraryTrait" : "LibraryMemory", {
                    environmentId,
                    item: row.target.item,
                  }),
              })}
        />,
      ])}
      {moreLine === "" && toggleLabel === "" ? null : (
        <View layout={{ gap: 8, paddingLeft: 20, paddingRight: 20, paddingTop: 12 }}>
          {moreLine === "" ? null : <DetailText tone="muted" text={moreLine} />}
          {toggleLabel === "" ? null : (
            <Button fullWidth compact label={toggleLabel} onPress={() => setExpanded(!expanded)} />
          )}
        </View>
      )}
    </View>
  );
}
