import { useAtomValue } from "@effect/atom-react";
import { sortProjectsByGroupOrder } from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  groupProjectBoard,
  projectTicketStatusParts,
  summarizeProjectTickets,
  ticketSourceName,
  type ProjectTicketSummary,
} from "@t3tools/client-runtime/state/tickets";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useMemo } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { useTicketListing } from "../../state/tickets.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { projectOrderFamily } from "../keyboard/CommandPalette.tsx";

const projectKey = (environmentId: string, projectId: string) => `${environmentId}:${projectId}`;

function ProjectRow(props: {
  readonly project: EnvironmentProject;
  readonly summary: ProjectTicketSummary;
  readonly source: string | null;
  readonly sidebarPane: boolean;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const { summary, sidebarPane } = props;
  const line = projectTicketStatusParts(summary)
    .map((part) => m(part))
    .join(" · ");
  const dot =
    summary.needsYou > 0 ? theme.warningForeground : summary.inProgress > 0 ? theme.done : null;
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityTitle={[props.project.title, line, props.source].filter(Boolean).join(", ")}
      layout={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}
      style={{
        cornerRadius: 16,
        ...(props.selected
          ? { background: theme.splitSelection }
          : sidebarPane
            ? {}
            : { background: theme.groupedCard }),
      }}
    >
      <View
        layout={{ width: 8, height: 8 }}
        style={dot === null ? {} : { background: dot, cornerRadius: 4 }}
      />
      <View layout={{ flex: 1, gap: 2 }}>
        <Text fontSize={16} fontWeight="medium" color={theme.foreground} numberOfLines={1}>
          {props.project.title}
        </Text>
        <Text
          fontSize={12}
          color={summary.needsYou > 0 ? theme.warningForeground : theme.muted}
          numberOfLines={1}
        >
          {line}
        </Text>
      </View>
      {props.source !== null ? (
        <Text fontSize={11} color={theme.muted} numberOfLines={1}>
          {props.source}
        </Text>
      ) : null}
      <Icon name="chevron.right" size={12} color={theme.iconMuted} />
    </Pressable>
  );
}

/**
 * Tare3's Chats tab: each project with a one-line status and where its tickets come from.
 * Searching still searches threads, in the thread list this takes the place of.
 */
export function ProjectsHomeList(props: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly sidebarPane: boolean;
  /** The project open beside the list, as `environmentId:projectId`. */
  readonly selectedProjectKey: string | null;
  readonly onSelectProject: (project: EnvironmentProject) => void;
  readonly onAddProject: () => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const listing = useTicketListing();
  const bottomPadding = useListBottomPadding(16);
  const order = useAtomValue(projectOrderFamily(m));
  const projects = useMemo(
    () =>
      sortProjectsByGroupOrder(
        props.projects.filter(
          (project) => project.archivedAt == null && project.isScratch !== true,
        ),
        order,
      ),
    [props.projects, order],
  );
  const threadsByProject = useMemo(() => {
    const byProject = new Map<string, EnvironmentThreadShell[]>();
    for (const thread of props.threads) {
      if (thread.archivedAt !== null) continue;
      const key = projectKey(thread.environmentId, thread.projectId);
      const list = byProject.get(key);
      if (list) list.push(thread);
      else byProject.set(key, [thread]);
    }
    return byProject;
  }, [props.threads]);

  return (
    <ScrollPage
      lazy
      gap={8}
      paddingTop={8}
      paddingBottom={bottomPadding}
      paddingHorizontal={props.sidebarPane ? 8 : 16}
      background={props.sidebarPane ? theme.drawer : theme.screen}
    >
      {listing.error !== null ? (
        <Text
          key="error"
          fontSize={12}
          color={theme.danger}
          numberOfLines={0}
          layout={{ paddingLeft: 4, paddingRight: 4 }}
        >
          {listing.error}
        </Text>
      ) : null}
      {projects.map((project) => {
        const key = projectKey(project.environmentId, project.id);
        const ref = { environmentId: project.environmentId, projectId: project.id };
        const scope = listing.scopeFor([ref]);
        return (
          <ProjectRow
            key={key}
            project={project}
            summary={summarizeProjectTickets(
              groupProjectBoard({
                entries: listing.entriesFor([ref]),
                threads: threadsByProject.get(key) ?? [],
              }),
            )}
            source={
              scope === null ? null : (ticketSourceName(scope.scope.tracker) ?? m(msg("Local")))
            }
            sidebarPane={props.sidebarPane}
            selected={props.selectedProjectKey === key}
            onPress={() => props.onSelectProject(project)}
          />
        );
      })}
      <Pressable
        key="add-project"
        onPress={props.onAddProject}
        layout={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}
      >
        <Icon name="plus" size={14} color={theme.iconMuted} />
        <Text fontSize={14} color={theme.muted}>
          {m(msg("Add a project"))}
        </Text>
      </Pressable>
    </ScrollPage>
  );
}
