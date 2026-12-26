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
import { StackActions, useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { Fragment, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEnvironmentQuery } from "../../state/query";
import { tareLibraryEnvironment } from "../../state/tareLibrary";

function RecentRow(props: {
  readonly row: TareRecentRow;
  readonly titles: TareProjectTitles | undefined;
  /** Absent for a lesson or a skill draft, which is decided on this page, further down. */
  readonly onPress?: () => void;
}) {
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
  const content = (
    <>
      <Text className="text-base text-foreground" numberOfLines={2}>
        {row.text}
      </Text>
      <View className="flex-row gap-2">
        <Text className="min-w-0 shrink text-xs text-foreground-muted" numberOfLines={1}>
          {line}
        </Text>
        {waiting === "" ? null : <Text className="text-xs text-warning-foreground">{waiting}</Text>}
      </View>
    </>
  );
  return props.onPress === undefined ? (
    <View className="gap-1 border-b border-border-subtle px-5 py-2">{content}</View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[row.text, line, waiting].filter((piece) => piece !== "").join(", ")}
      className="gap-1 border-b border-border-subtle px-5 py-2 active:bg-subtle"
      onPress={props.onPress}
    >
      {content}
    </Pressable>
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
  const m = useMessages();
  const navigation = useNavigation();
  const [project, setProject] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const memory = useEnvironmentQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  if (memory.data === null) return null;
  const titles = memory.data.projectTitles;
  const feed = tareRecentFeed({
    memory: memory.data,
    lessons: props.lessons,
    drafts: props.drafts,
    project,
  });
  if (feed.rows.length === 0) return null;
  const rows = expanded ? feed.rows : feed.rows.slice(0, TARE_RECENT_COLLAPSED);
  const toggleLabel = tareRecentToggleLabel(feed, expanded, m);
  const moreLine = expanded ? tareRecentMoreLine(feed, m) : "";
  const undatedFrom = tareRecentUndatedFrom(feed.rows);
  return (
    <View>
      <Text className="px-5 pb-1 pt-5 font-t3-medium text-xs uppercase tracking-wide text-foreground-muted">
        {tareRecentTitle(m)}
      </Text>
      {feed.projects.length === 0 ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2 px-5 py-2"
        >
          <Chip
            size="small"
            label={tareRecentAllProjects(m)}
            selected={feed.project === null}
            onPress={() => setProject(null)}
          />
          {feed.projects.map((name) => (
            <Chip
              key={name}
              size="small"
              label={tareProjectLabel(name, titles).label}
              selected={name === feed.project}
              onPress={() => setProject(name)}
            />
          ))}
        </ScrollView>
      )}
      {rows.map((row, index) => (
        <Fragment key={row.key}>
          {index === undatedFrom ? (
            <Text className="px-5 pb-1 pt-4 text-xs text-foreground-muted">
              {tareRecentUndatedLabel(m)}
            </Text>
          ) : null}
          <RecentRow
            row={row}
            titles={titles}
            {...(row.target.page === "learning"
              ? {}
              : {
                  onPress: () =>
                    navigation.dispatch(
                      StackActions.push(
                        row.target.page === "you" ? "LibraryTrait" : "LibraryMemory",
                        { environmentId, item: row.target.item },
                      ),
                    ),
                })}
          />
        </Fragment>
      ))}
      {moreLine === "" ? null : (
        <Text className="px-5 pt-2 text-xs text-foreground-muted">{moreLine}</Text>
      )}
      {toggleLabel === "" ? null : (
        <View className="px-5 pt-3">
          <Button
            fullWidth
            size="compact"
            label={toggleLabel}
            onPress={() => setExpanded(!expanded)}
          />
        </View>
      )}
    </View>
  );
}
