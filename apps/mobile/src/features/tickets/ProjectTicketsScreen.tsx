import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  groupProjectBoard,
  isTicketStalled,
  ORCHESTRATOR_CHILD_STATE_LABELS,
  orchestratorChildRows,
  orchestratorChildTitle,
  TICKET_COLUMN_LABELS,
  TICKET_STALLED_LABEL,
  ticketActivity,
  ticketSourceName,
  ticketStateBesideColumn,
  type TicketColumn,
  type TicketGroup,
} from "@t3tools/client-runtime/state/tickets";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { ANDROID_READING_MAX_WIDTH, CHAT_CONTENT_MAX_WIDTH } from "../../lib/layout";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useProject } from "../../state/entities";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { useAndroidWorkspaceBack } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useOpenThread } from "../threads/thread-inspector-navigation";
import { confirmDiscardTicketDraft, openDraft, openProjectOrchestrator } from "./ticketActions";
import { useTicketDrafts, type TicketDraft } from "./ticketThreadMarks";
import { useTicketListing } from "./useTicketListing";

export type ProjectTicketsParams = {
  readonly environmentId: string;
  readonly projectId: string;
};

// What is moving first, then what is waiting to move, then what is finished.
const PILL_COLUMNS: ReadonlyArray<TicketColumn> = [
  "inProgress",
  "ready",
  "review",
  "backlog",
  "done",
];

/** What a ticket's conversations are doing; `single` drops the counts, for one conversation. */
function ActivityLine(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly idle: string;
  readonly single?: boolean;
}) {
  const gt = useGT();
  const activity = ticketActivity(props.threads);
  const count = activity.conversations;
  const [text, className] =
    activity.needsYou > 0
      ? [
          props.single
            ? gt`Needs you`
            : gt`${plural(
                { count },
                {
                  one: part`Needs you · ${{ count }} conversation`,
                  other: part`Needs you · ${{ count }} conversations`,
                },
              )}`,
          "text-warning-foreground",
        ]
      : activity.working > 0
        ? [
            props.single
              ? gt({ context: "a conversation's agent is at work" })`Working`
              : gt`${plural(
                  { count },
                  {
                    one: part`Working · ${{ count }} conversation`,
                    other: part`Working · ${{ count }} conversations`,
                  },
                )}`,
            "text-adaptive-emerald-600-400",
          ]
        : count > 0 && !props.single
          ? [
              gt`${plural(
                { count },
                { one: part`${{ count }} conversation`, other: part`${{ count }} conversations` },
              )}`,
              "text-foreground-muted",
            ]
          : [props.idle, "text-foreground-muted"];
  if (text === "") return null;
  return (
    <Text className={cn("text-xs", className)} numberOfLines={2}>
      {text}
    </Text>
  );
}

/** A ticket in progress that nothing is moving. Only the mark follows the clock, not its list. */
function StalledMark(props: { readonly threads: ReadonlyArray<EnvironmentThreadShell> }) {
  const m = useMessages();
  const gt = useGT();
  const nowMs = useNowMinuteMs();
  if (!isTicketStalled({ column: "inProgress", threads: props.threads }, nowMs)) return null;
  return (
    <View
      accessible
      accessibilityLabel={gt`Stalled: no conversation on this ticket is running or waiting on you.`}
      className="rounded-full bg-warning/15 px-1.5 py-0.5"
    >
      <Text className="text-2xs font-t3-medium text-warning-foreground">
        {m(TICKET_STALLED_LABEL)}
      </Text>
    </View>
  );
}

function TicketRow(props: {
  readonly ticket: TicketGroup<EnvironmentThreadShell, TicketDraft>;
  readonly column: TicketColumn;
  readonly onPress: () => void;
  readonly onOpenDraft: (draft: TicketDraft) => void;
  readonly onDiscardDraft: (draft: TicketDraft) => void;
}) {
  const gt = useGT();
  const { ticket } = props;
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Ticket ${{ key: ticket.ticket.displayKey }}, ${{ title: ticket.ticket.title }}`}
      onPress={props.onPress}
      className="flex-row items-center gap-3 rounded-2xl bg-grouped-card p-3 active:opacity-70"
    >
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <Text className="font-mono text-2xs text-foreground-muted" numberOfLines={1}>
            {ticket.ticket.displayKey}
          </Text>
          {props.column === "inProgress" && ticket.threads.length > 0 ? (
            <StalledMark threads={ticket.threads} />
          ) : null}
        </View>
        <Text className="text-sm font-t3-medium text-foreground" numberOfLines={2}>
          {ticket.ticket.title}
        </Text>
        <ActivityLine
          threads={ticket.threads}
          idle={
            ticketStateBesideColumn(ticket.entry?.state, props.column) ?? gt`No conversations yet`
          }
        />
      </View>
      <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
  if (ticket.drafts.length === 0) return row;
  return (
    <View className="gap-1">
      {row}
      {ticket.drafts.map((draft) => (
        <View
          key={draft.draftId}
          className="ms-4 flex-row items-center rounded-2xl bg-grouped-card"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Unsent draft on ${{ ticket: ticket.ticket.displayKey }}`}
            onPress={() => props.onOpenDraft(draft)}
            className="min-w-0 flex-1 flex-row items-center gap-2 py-3 ps-3 active:opacity-70"
          >
            <SymbolView name="square.and.pencil" size={14} tintColorClassName="accent-icon-muted" />
            <Text className="min-w-0 flex-1 text-sm text-foreground-muted" numberOfLines={1}>
              {gt`Unsent draft`}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Discard draft`}
            hitSlop={8}
            onPress={() => props.onDiscardDraft(draft)}
            className="p-3 active:opacity-70"
          >
            <SymbolView name="xmark" size={12} tintColorClassName="accent-icon-muted" />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

/** A project as its orchestrator and its tickets by state, with a way to file the next ticket. */
export function ProjectTicketsScreen({ route }: StaticScreenProps<ProjectTicketsParams>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const goBack = useAndroidWorkspaceBack();
  const openThread = useOpenThread();
  const { layout } = useAdaptiveWorkspaceLayout();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const projectId = ProjectId.make(route.params.projectId);
  const projectRef = { environmentId, projectId };
  const project = useProject(projectRef);
  const listing = useTicketListing();
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const ticketDrafts = useTicketDrafts();
  const grouped = groupProjectBoard({
    entries: listing.entriesFor([projectRef]),
    threads: threads.filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.projectId === projectId &&
        thread.archivedAt === null,
    ),
    drafts: ticketDrafts.filter(
      (draft) => draft.environmentId === environmentId && draft.projectId === projectId,
    ),
    columns: PILL_COLUMNS,
  });
  const fileTarget = listing.scopeFor([projectRef]);
  const [picked, setPicked] = useState<TicketColumn | null>(null);
  const [delegatedOpen, setDelegatedOpen] = useState(false);
  const [delegatedAll, setDelegatedAll] = useState(false);
  const delegated = orchestratorChildRows(grouped.delegated, delegatedAll);
  const column =
    picked ?? grouped.columns.find((entry) => entry.tickets.length > 0)?.column ?? PILL_COLUMNS[0]!;
  const tickets = grouped.columns.find((entry) => entry.column === column)?.tickets ?? [];
  const projectTitle = project?.title ?? gt`Project`;
  const source = fileTarget === null ? null : ticketSourceName(fileTarget.scope.tracker);
  const subtitle =
    fileTarget === null
      ? listing.isPending
        ? null
        : gt`No ticket tracker`
      : source === null
        ? gt`Local tickets`
        : gt`Tickets from ${{ source }} · ${{ scope: fileTarget.scope.scope }}`;
  const contentMaxWidth =
    Platform.OS === "android"
      ? ANDROID_READING_MAX_WIDTH
      : layout.usesSplitView
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;

  const openOrchestrator = () =>
    void openProjectOrchestrator({
      navigation,
      messages: m,
      project: { environmentId, projectId, title: projectTitle },
      orchestrator:
        grouped.orchestrator === null
          ? null
          : {
              environmentId: String(grouped.orchestrator.environmentId),
              threadId: String(grouped.orchestrator.id),
            },
    });
  const openTicket = (ticket: TicketGroup<EnvironmentThreadShell, TicketDraft>) =>
    navigation.dispatch(
      StackActions.push("Issue", {
        environmentId: String(environmentId),
        projectId: String(ticket.ticket.projectId),
        tracker: ticket.ticket.tracker,
        host: ticket.ticket.host,
        scope: ticket.ticket.scope,
        issueKey: ticket.ticket.key,
        ...(ticket.entry === null ? {} : { initialSummary: ticket.entry }),
      }),
    );
  const newTicket = () => {
    if (fileTarget === null) return;
    const { scope } = fileTarget;
    navigation.navigate("NewTicket", {
      environmentId: String(fileTarget.environmentId),
      projectId: String(scope.projectId),
      projectTitle,
      tracker: scope.tracker,
      ...(scope.host === undefined ? {} : { host: scope.host }),
      scope: scope.scope,
    });
  };

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={projectTitle}
        subtitle={subtitle}
        onBackToList={goBack}
        actions={[
          {
            accessibilityLabel: gt`Refresh tickets`,
            icon: "arrow.clockwise",
            loading: listing.isPending,
            disabled: listing.isPending,
            onPress: listing.refresh,
          },
        ]}
      />
      <ScreenContent>
        <NativeScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 32 }}
        >
          <View className="w-full gap-4 self-center" style={{ maxWidth: contentMaxWidth }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Open the project orchestrator`}
              onPress={openOrchestrator}
              className="flex-row items-center gap-3 rounded-2xl bg-grouped-card p-3 active:opacity-70"
            >
              <SymbolView
                name="bubble.left.and.bubble.right"
                size={18}
                tintColorClassName="accent-icon"
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-t3-medium text-foreground">
                  {gt`Project orchestrator`}
                </Text>
                {grouped.orchestrator === null ? (
                  <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                    {gt`Talk about ${{ project: projectTitle }} as a whole, plan, file tickets`}
                  </Text>
                ) : (
                  <ActivityLine
                    single
                    threads={[grouped.orchestrator]}
                    idle={gt`Talk about ${{ project: projectTitle }} as a whole, plan, file tickets`}
                  />
                )}
              </View>
              <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
            </Pressable>

            {grouped.delegated.length > 0 ? (
              <View className="gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: delegatedOpen }}
                  onPress={() => setDelegatedOpen((open) => !open)}
                  className="flex-row items-center gap-2 px-1 active:opacity-70"
                >
                  <Text className="flex-1 text-xs font-t3-medium text-foreground-muted">
                    {gt`Started by the orchestrator`}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{grouped.delegated.length}</Text>
                  <SymbolView
                    name={delegatedOpen ? "chevron.down" : "chevron.right"}
                    size={11}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
                {delegatedOpen
                  ? delegated.rows.map(({ thread, state }) => (
                      <Pressable
                        key={thread.id}
                        accessibilityRole="button"
                        accessibilityLabel={gt`Open thread ${{ title: orchestratorChildTitle(thread) }}`}
                        onPress={() =>
                          openThread({
                            environmentId: String(thread.environmentId),
                            threadId: String(thread.id),
                          })
                        }
                        className="flex-row items-center gap-3 rounded-2xl bg-grouped-card p-3 active:opacity-70"
                      >
                        <View className="min-w-0 flex-1 gap-0.5">
                          <Text className="text-sm text-foreground" numberOfLines={2}>
                            {orchestratorChildTitle(thread) || gt`Untitled thread`}
                          </Text>
                          <Text
                            className={cn(
                              "text-xs",
                              state === "needsYou"
                                ? "text-warning-foreground"
                                : state === "working"
                                  ? "text-adaptive-emerald-600-400"
                                  : state === "stopped"
                                    ? "text-danger-foreground"
                                    : "text-foreground-muted",
                            )}
                          >
                            {m(ORCHESTRATOR_CHILD_STATE_LABELS[state])}
                          </Text>
                        </View>
                        <SymbolView
                          name="chevron.right"
                          size={12}
                          tintColorClassName="accent-icon-muted"
                        />
                      </Pressable>
                    ))
                  : null}
                {delegatedOpen && (delegated.hidden > 0 || delegatedAll) ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setDelegatedAll((all) => !all)}
                    className="px-1 py-1 active:opacity-70"
                  >
                    <Text className="text-xs text-foreground-muted">
                      {delegated.hidden > 0
                        ? gt`Show ${{ count: delegated.hidden }} older`
                        : gt`Show fewer`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            <View className="flex-row flex-wrap gap-2" accessibilityRole="tablist">
              {grouped.columns.map((entry) => (
                <Chip
                  key={entry.column}
                  label={`${m(TICKET_COLUMN_LABELS[entry.column])} ${entry.tickets.length}`}
                  selected={entry.column === column}
                  onPress={() => setPicked(entry.column)}
                />
              ))}
            </View>

            {listing.error !== null ? (
              <Text selectable className="text-sm text-danger-foreground">
                {listing.error}
              </Text>
            ) : null}

            {tickets.length === 0 ? (
              <EmptyState
                variant="plain"
                title={
                  listing.isPending
                    ? gt`Loading tickets…`
                    : gt`Nothing in ${{ column: m(TICKET_COLUMN_LABELS[column]) }}`
                }
                detail={
                  listing.isPending
                    ? ""
                    : column === "inProgress"
                      ? gt`Start a conversation on a ready ticket, or ask the orchestrator what to do next.`
                      : gt`Tickets show here as they move along the board.`
                }
              />
            ) : (
              <View className="gap-2">
                {tickets.map((ticket) => (
                  <TicketRow
                    key={ticket.identity}
                    ticket={ticket}
                    column={column}
                    onPress={() => openTicket(ticket)}
                    onOpenDraft={(draft) =>
                      openDraft(
                        navigation,
                        { environmentId, projectId, title: projectTitle },
                        draft.draftId,
                      )
                    }
                    onDiscardDraft={(draft) => confirmDiscardTicketDraft(m, draft)}
                  />
                ))}
              </View>
            )}

            {grouped.other.length > 0 ? (
              <View className="gap-2">
                <Text className="px-1 text-xs font-t3-medium text-foreground-muted">
                  {gt`Other conversations`}
                </Text>
                {grouped.other.map((thread) => (
                  <Pressable
                    key={thread.id}
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open thread ${{ title: thread.title }}`}
                    onPress={() =>
                      openThread({
                        environmentId: String(thread.environmentId),
                        threadId: String(thread.id),
                      })
                    }
                    className="flex-row items-center gap-3 rounded-2xl bg-grouped-card p-3 active:opacity-70"
                  >
                    <SymbolView
                      name="bubble.left"
                      size={15}
                      tintColorClassName="accent-icon-muted"
                    />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-sm text-foreground" numberOfLines={2}>
                        {thread.title || gt`Untitled thread`}
                      </Text>
                      <ActivityLine single threads={[thread]} idle="" />
                    </View>
                    <SymbolView
                      name="chevron.right"
                      size={12}
                      tintColorClassName="accent-icon-muted"
                    />
                  </Pressable>
                ))}
              </View>
            ) : null}

            <Button
              icon="plus"
              label={gt`New ticket`}
              disabled={fileTarget === null}
              onPress={newTicket}
            />
            {fileTarget === null && !listing.isPending ? (
              <Text className="px-1 text-xs text-foreground-muted">
                {gt`${{ project: projectTitle }} has no tracker this device can file tickets in.`}
              </Text>
            ) : null}
          </View>
        </NativeScrollView>
      </ScreenContent>
    </View>
  );
}
