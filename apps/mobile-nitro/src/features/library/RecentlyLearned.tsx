import {
  TARE_RECENT_COLLAPSED,
  tareRecentAllProjects,
  tareRecentFeed,
  tareRecentKindLabel,
  tareRecentMoreLine,
  tareRecentNoneForProject,
  tareRecentRowLine,
  tareRecentTitle,
  tareRecentToggleLabel,
  type TareRecentRow,
} from "@t3tools/client-runtime/state/tare-recent";
import type { EnvironmentId, TareLesson, TareSkillDraftSummary } from "@t3tools/contracts";
import { useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { tareLibraryEnvironment } from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { FilterChips } from "../forge/ForgeUI.tsx";
import { DetailText, useLibraryQuery } from "./LibraryUI.tsx";

const ALL_PROJECTS = "";
const ROW_LAYOUT = { gap: 4, paddingLeft: 20, paddingRight: 20, paddingTop: 8, paddingBottom: 8 };

function RecentRow(props: {
  readonly row: TareRecentRow;
  /** Absent for a lesson or a skill draft, which is decided on this page, further down. */
  readonly onPress?: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { row } = props;
  const line = [tareRecentKindLabel(row.kind, m), tareRecentRowLine(row, m, undefined, locale)]
    .filter((piece) => piece !== "")
    .join(" · ");
  const content = [
    <Text key="text" fontSize={16} color={theme.foreground} numberOfLines={1}>
      {row.text}
    </Text>,
    <Text key="line" fontSize={12} color={theme.muted} numberOfLines={1}>
      {line}
    </Text>,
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
  const feed = tareRecentFeed({
    memory: memory.data,
    lessons: props.lessons,
    drafts: props.drafts,
    project: project === ALL_PROJECTS ? null : project,
  });
  if (feed.rows.length === 0 && project === ALL_PROJECTS) return null;
  const rows = expanded ? feed.rows : feed.rows.slice(0, TARE_RECENT_COLLAPSED);
  const toggleLabel = tareRecentToggleLabel(feed, expanded, m);
  const moreLine = expanded ? tareRecentMoreLine(feed, m) : "";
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
              ...feed.projects.map((name) => ({ value: name, label: name })),
            ]}
            selected={project}
            onSelect={setProject}
          />
        </View>
      )}
      {rows.length === 0 ? (
        <View layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 8, paddingBottom: 8 }}>
          <DetailText tone="muted" text={tareRecentNoneForProject(m)} />
        </View>
      ) : (
        rows.map((row) => (
          <RecentRow
            key={row.key}
            row={row}
            {...(row.target.page === "learning"
              ? {}
              : {
                  onPress: () =>
                    navigation.push(row.target.page === "you" ? "LibraryTrait" : "LibraryMemory", {
                      environmentId,
                      item: row.target.item,
                    }),
                })}
          />
        ))
      )}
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
