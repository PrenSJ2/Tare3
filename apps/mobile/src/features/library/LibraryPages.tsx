import {
  filterTareMemoryPages,
  tareMemoryPageCitation,
  tareMemoryPageCount,
  tareMemoryPageKind,
  tareMemoryPages,
  tareMemoryPageSectionTitle,
  tareMemoryPageTitle,
} from "@t3tools/client-runtime/state/tare-pages";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironmentQuery } from "../../state/query";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import type { LibraryPageParams } from "./libraryPresentation";

/** tare's memory as pages to read: one row per project and tool, opening the page. */
export function PagesList(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const memory = useEnvironmentQuery(
    tareLibraryEnvironment.memory({ environmentId: props.environmentId, input: {} }),
  );
  if (memory.data === null) {
    return (
      <EmptyState
        variant="plain"
        title={
          memory.error === null ? gt`Reading tare's memory…` : gt`Could not read tare's memory`
        }
        detail={memory.error ?? gt`One moment.`}
        {...(memory.error === null ? {} : { actionLabel: gt`Retry`, onAction: memory.refresh })}
      />
    );
  }
  const pages = tareMemoryPages(memory.data);
  const titles = memory.data.projectTitles;
  const shown = filterTareMemoryPages(pages, "all", props.query);
  if (shown.length === 0) {
    return pages.length === 0 ? (
      <EmptyState
        variant="plain"
        title={gt`No pages yet`}
        detail={gt`Each project and tool gets a page here once tare has a finding about it that you kept.`}
      />
    ) : (
      <EmptyState variant="plain" title={gt`Nothing matches`} detail={gt`Try another search.`} />
    );
  }
  return (
    <View className="pt-3">
      {shown.map((page) => {
        const title = tareMemoryPageTitle(page, m, titles);
        const line = `${tareMemoryPageKind(page, m)} · ${tareMemoryPageCount(page, m)}`;
        return (
          <Pressable
            key={page.key}
            accessibilityRole="button"
            accessibilityLabel={`${title}, ${line}`}
            className="gap-1 border-b border-border-subtle px-5 py-3 active:bg-subtle"
            onPress={() =>
              navigation.dispatch(
                StackActions.push("LibraryPage", {
                  environmentId: props.environmentId,
                  page: page.key,
                }),
              )
            }
          >
            <Text className="text-base text-foreground" numberOfLines={2}>
              {title}
            </Text>
            <Text className="text-xs text-foreground-muted">{line}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function LibraryPageRouteScreen({ route }: StaticScreenProps<LibraryPageParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const memory = useEnvironmentQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const page =
    memory.data === null
      ? null
      : (tareMemoryPages(memory.data).find((candidate) => candidate.key === route.params.page) ??
        null);
  const openEntry = (name: string) =>
    navigation.dispatch(
      StackActions.push("LibraryMemory", {
        environmentId: route.params.environmentId,
        item: tareMemoryPageCitation(name),
      }),
    );
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={
          page === null
            ? gt({ context: "page title, one readable page of tare's memory" })`Page`
            : tareMemoryPageTitle(page, m, memory.data?.projectTitles)
        }
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={
          <RefreshControl
            refreshing={memory.isPending && memory.data !== null}
            onRefresh={memory.refresh}
          />
        }
      >
        {page === null ? (
          <EmptyState
            variant="plain"
            title={
              memory.data !== null
                ? gt`This page is empty now`
                : memory.error === null
                  ? gt`Reading tare's memory…`
                  : gt`Could not read tare's memory`
            }
            detail={
              memory.data !== null
                ? gt`Nothing tare keeps is filed under it any more.`
                : (memory.error ?? gt`One moment.`)
            }
          />
        ) : (
          <View className="gap-5 px-5 pt-4">
            <Text className="text-xs text-foreground-muted">
              {tareMemoryPageKind(page, m)} · {tareMemoryPageCount(page, m)}
            </Text>
            {page.sections.map((section) => (
              <View key={section.heading ?? ""} className="gap-1">
                <Text className="font-t3-medium text-xs uppercase tracking-wide text-foreground-muted">
                  {tareMemoryPageSectionTitle(page, section, m)}
                </Text>
                {section.lines.map((line) => (
                  <Pressable
                    key={line.name}
                    accessibilityRole="button"
                    accessibilityHint={gt`Opens this entry in Memory`}
                    className="gap-1 border-b border-border-subtle py-3 active:bg-subtle"
                    onPress={() => openEntry(line.name)}
                  >
                    <Text className="text-base text-foreground">{line.summary}</Text>
                    {line.due ? (
                      <Text className="text-xs text-warning-foreground">
                        {gt({ context: "memory entry whose review date has passed" })`review due`}
                      </Text>
                    ) : null}
                    {line.when.length === 0 ? null : (
                      <Text className="text-xs text-foreground-muted">
                        {gt({
                          context: "the words that bring a preference in front of a prompt",
                        })`When a prompt mentions`}{" "}
                        {line.when.join(", ")}
                      </Text>
                    )}
                    <Text className="text-xs text-foreground-muted">{line.name}</Text>
                    {line.seeAlso.length === 0 ? null : (
                      <Text className="text-xs text-foreground-muted">
                        {gt({ context: "links to related memory entries follow" })`See also`}{" "}
                        {line.seeAlso.join(", ")}
                      </Text>
                    )}
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        )}
      </ScreenScrollView>
    </View>
  );
}
