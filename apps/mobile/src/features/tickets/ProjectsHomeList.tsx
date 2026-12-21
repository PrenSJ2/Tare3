import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  groupProjectTickets,
  summarizeProjectTickets,
  ticketSourceName,
  type ProjectTicketSummary,
} from "@t3tools/client-runtime/state/tickets";
import { isListedThreadLineage } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react-native";
import { use } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { usePaneRole } from "../../components/ui/Pane";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { settleLaunchSplashHomeRows } from "../home/home-launch-splash";
import { useProjectsInSidebarOrder } from "../home/projects-in-sidebar-order";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useTicketListing } from "./useTicketListing";

type Gt = ReturnType<typeof useGT>;

function statusParts(summary: ProjectTicketSummary, gt: Gt): string[] {
  const parts: string[] = [];
  if (summary.needsYou > 0) {
    const count = summary.needsYou;
    parts.push(
      gt`${plural({ count }, { one: part`${{ count }} needs you`, other: part`${{ count }} need you` })}`,
    );
  }
  if (summary.inProgress > 0) parts.push(gt`${{ count: summary.inProgress }} in progress`);
  if (summary.review > 0) parts.push(gt`${{ count: summary.review }} in review`);
  if (summary.ready > 0) parts.push(gt`${{ count: summary.ready }} ready`);
  if (parts.length > 0) return parts;
  const count = summary.open;
  return [
    count > 0
      ? gt`${plural({ count }, { one: part`${{ count }} open ticket`, other: part`${{ count }} open tickets` })}`
      : gt`No open tickets`,
  ];
}

function ProjectRow(props: {
  readonly project: EnvironmentProject;
  readonly summary: ProjectTicketSummary;
  readonly source: string | null;
  readonly sidebar: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { summary } = props;
  const line = statusParts(summary, gt).join(" · ");
  const dot =
    summary.needsYou > 0
      ? "bg-warning-foreground"
      : summary.inProgress > 0
        ? "bg-adaptive-emerald-600-400"
        : "bg-transparent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.project.title, line, props.source].filter(Boolean).join(", ")}
      onPress={props.onPress}
      className={cn(
        "flex-row items-center gap-3 rounded-2xl p-3",
        props.sidebar ? "active:bg-thread-hover" : "bg-grouped-card active:opacity-70",
      )}
    >
      <View className={cn("size-2 rounded-full", dot)} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          className={cn(
            "text-base font-t3-medium",
            props.sidebar ? "text-drawer-foreground" : "text-foreground",
          )}
          numberOfLines={1}
        >
          {props.project.title}
        </Text>
        <Text
          className={cn(
            "text-xs",
            summary.needsYou > 0
              ? "text-warning-foreground"
              : props.sidebar
                ? "text-drawer-foreground-muted"
                : "text-foreground-muted",
          )}
          numberOfLines={1}
        >
          {line}
        </Text>
      </View>
      {props.source !== null ? (
        <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
          {props.source}
        </Text>
      ) : null}
      <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}

/**
 * Tare3's threads tab: each project with a one-line status and where its tickets come from.
 * Searching still searches threads, in the thread list this takes the place of.
 */
export function ProjectsHomeList(props: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onSelectProject: (project: EnvironmentProject) => void;
  readonly onAddProject: () => void;
}) {
  const gt = useGT();
  const listing = useTicketListing();
  const workspace = useWorkspaceTabControls();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const columnMetrics = useNativeColumnLayoutMetrics();
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebar = usePaneRole() === "sidebar" && primaryColumn !== null;
  const projects = useProjectsInSidebarOrder(
    props.projects.filter((project) => project.archivedAt == null && project.isScratch !== true),
  );
  const threadsByProject = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of props.threads) {
    if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) continue;
    const key = scopedProjectKey(thread.environmentId, thread.projectId);
    const list = threadsByProject.get(key);
    if (list) list.push(thread);
    else threadsByProject.set(key, [thread]);
  }
  const bottom = Math.max(
    columnMetrics?.safeArea.bottom ?? insets.bottom,
    24,
    workspace?.bottomClearance ?? 0,
  );

  const rows = projects.map((project) => {
    const ref = { environmentId: project.environmentId, projectId: project.id };
    const summary = summarizeProjectTickets(
      groupProjectTickets({
        entries: listing.entriesFor([ref]),
        threads: threadsByProject.get(scopedProjectKey(project.environmentId, project.id)) ?? [],
      }),
    );
    const scope = listing.scopeFor([ref]);
    const source = scope === null ? null : (ticketSourceName(scope.scope.tracker) ?? gt`Local`);
    return (
      <ProjectRow
        key={scopedProjectKey(project.environmentId, project.id)}
        project={project}
        summary={summary}
        source={source}
        sidebar={sidebar}
        onPress={() => props.onSelectProject(project)}
      />
    );
  });

  const scrollView = (
    <ScrollView
      className={sidebar ? "bg-drawer" : "bg-screen"}
      style={{ flex: 1 }}
      contentInsetAdjustmentBehavior="never"
      contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
      automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        gap: 8,
        paddingTop: Platform.OS === "ios" ? 8 : 16,
        paddingHorizontal: sidebar ? 8 : 16,
        paddingBottom: bottom,
      }}
    >
      {listing.error !== null ? (
        <Text selectable className="px-1 text-xs text-danger-foreground">
          {listing.error}
        </Text>
      ) : null}
      {rows}
      <Pressable
        accessibilityRole="button"
        onPress={props.onAddProject}
        className="flex-row items-center gap-3 rounded-2xl p-3 active:opacity-70"
      >
        <SymbolView name="plus" size={14} tintColorClassName="accent-icon-muted" />
        <Text className="text-sm text-foreground-muted">{gt`Add a project`}</Text>
      </Pressable>
    </ScrollView>
  );

  return (
    <View className={cn("flex-1", sidebar ? "bg-drawer" : "bg-screen")}>
      <ScreenContent surface={sidebar ? "drawer" : "screen"}>
        <View className="flex-1" onLayout={settleLaunchSplashHomeRows}>
          {Platform.OS === "ios" ? (
            // Registered explicitly; layout and header siblings hide it from UIKit.
            <NativeScrollViewMarker style={{ flex: 1 }}>{scrollView}</NativeScrollViewMarker>
          ) : (
            scrollView
          )}
        </View>
      </ScreenContent>
    </View>
  );
}
