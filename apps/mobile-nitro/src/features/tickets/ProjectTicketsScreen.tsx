import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  groupProjectBoard,
  isTicketStalled,
  ORCHESTRATOR_CHILD_STATE_LABELS,
  orchestratorChildRows,
  orchestratorChildTitle,
  TICKET_COLUMN_LABELS,
  TICKET_PILL_COLUMNS,
  TICKET_STALLED_LABEL,
  ticketActivityLine,
  ticketSourceName,
  ticketStateBesideColumn,
  type OrchestratorChildState,
  type TicketActivityTone,
  type TicketColumn,
  type TicketGroup,
} from "@t3tools/client-runtime/state/tickets";
import { msg } from "gt-i18n";
import { Platform } from "nitro-ui-core";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { useMemo, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { useIsSplitExpanded } from "../../navigation/splitView.ts";
import type { DetailRoutes } from "../../routes.ts";
import { projectAtomOrNone, steadyNavigationThreadShellsAtom } from "../../state/threads.ts";
import { type TicketDraft, useTicketDrafts, useTicketListing } from "../../state/tickets.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { ButtonChip, ChipRow } from "../../ui/MenuChips.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { ANDROID_READING_MAX_WIDTH, CHAT_CONTENT_MAX_WIDTH } from "../thread/embedWidth.logic.ts";
import { useNowMinuteMs } from "../usage/UsageLimits.tsx";
import { confirmDiscardTicketDraft, openDraft, openProjectOrchestrator } from "./ticketActions.ts";

type Ticket = TicketGroup<EnvironmentThreadShell, TicketDraft>;

const CARD_LAYOUT = { flexDirection: "row", alignItems: "center", gap: 12, padding: 12 } as const;

const activityColor = (theme: Theme, tone: TicketActivityTone) =>
  tone === "needsYou" ? theme.warningForeground : tone === "working" ? theme.done : theme.muted;

const childStateColor = (theme: Theme, state: OrchestratorChildState) =>
  state === "needsYou"
    ? theme.warningForeground
    : state === "working"
      ? theme.done
      : state === "stopped"
        ? theme.danger
        : theme.muted;

/** What a ticket's conversations are doing; `single` drops the counts, for one conversation. */
function ActivityLine(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly idle: string;
  readonly single?: boolean;
}) {
  const m = useMessages();
  const theme = useTheme();
  const line = ticketActivityLine(props.threads, props.single);
  const text = line === null ? props.idle : m(line.text);
  if (text === "") return null;
  return (
    <Text fontSize={12} color={activityColor(theme, line?.tone ?? "muted")} numberOfLines={2}>
      {text}
    </Text>
  );
}

/**
 * A ticket in progress that nothing is moving. Only the mark follows the clock, not its list.
 * apps/mobile also speaks why; a Nitro View takes no accessibility label.
 */
function StalledMark(props: { readonly threads: ReadonlyArray<EnvironmentThreadShell> }) {
  const m = useMessages();
  const theme = useTheme();
  const nowMs = useNowMinuteMs();
  if (!isTicketStalled({ column: "inProgress", threads: props.threads }, nowMs)) return null;
  return (
    <View
      layout={{ paddingLeft: 6, paddingRight: 6, paddingTop: 2, paddingBottom: 2 }}
      style={{ background: theme.warningBackground, cornerRadius: 9 }}
    >
      <Text fontSize={11} fontWeight="medium" color={theme.warningForeground}>
        {m(TICKET_STALLED_LABEL)}
      </Text>
    </View>
  );
}

/** A card that opens something: a leading mark, its lines, and a chevron. */
function CardRow(props: {
  readonly accessibilityTitle: string;
  readonly onPress: () => void;
  readonly icon?: { readonly name: string; readonly size: number; readonly muted?: boolean };
  readonly children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityTitle={props.accessibilityTitle}
      layout={CARD_LAYOUT}
      style={{ background: theme.groupedCard, cornerRadius: 16 }}
    >
      {props.icon ? (
        <Icon
          name={props.icon.name}
          size={props.icon.size}
          color={props.icon.muted ? theme.iconMuted : theme.icon}
        />
      ) : null}
      <View layout={{ flex: 1, gap: 2 }}>{props.children}</View>
      <Icon name="chevron.right" size={12} color={theme.iconMuted} />
    </Pressable>
  );
}

function TicketRow(props: {
  readonly ticket: Ticket;
  readonly column: TicketColumn;
  readonly onPress: () => void;
  readonly onOpenDraft: (draft: TicketDraft) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const { ticket } = props;
  return (
    <View layout={{ gap: 4 }}>
      <CardRow
        accessibilityTitle={m(
          msg`Ticket ${{ key: ticket.ticket.displayKey }}, ${{ title: ticket.ticket.title }}`,
        )}
        onPress={props.onPress}
      >
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text fontSize={11} color={theme.muted} numberOfLines={1}>
            {ticket.ticket.displayKey}
          </Text>
          {props.column === "inProgress" && ticket.threads.length > 0 ? (
            <StalledMark threads={ticket.threads} />
          ) : null}
        </View>
        <Text fontSize={14} fontWeight="medium" color={theme.foreground} numberOfLines={2}>
          {ticket.ticket.title}
        </Text>
        <ActivityLine
          threads={ticket.threads}
          idle={
            ticketStateBesideColumn(ticket.entry?.state, props.column) ??
            m(msg("No conversations yet"))
          }
        />
      </CardRow>
      {ticket.drafts.map((draft) => (
        <View
          key={draft.draftId}
          layout={{ flexDirection: "row", alignItems: "center", marginLeft: 16 }}
          style={{ background: theme.groupedCard, cornerRadius: 16 }}
        >
          <Pressable
            onPress={() => props.onOpenDraft(draft)}
            accessibilityTitle={m(msg`Unsent draft on ${{ ticket: ticket.ticket.displayKey }}`)}
            layout={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingTop: 12,
              paddingBottom: 12,
              paddingLeft: 12,
            }}
          >
            <Icon name="square.and.pencil" size={14} color={theme.iconMuted} />
            <Text fontSize={14} color={theme.muted} numberOfLines={1} layout={{ flex: 1 }}>
              {m(msg("Unsent draft"))}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void confirmDiscardTicketDraft(draft)}
            accessibilityTitle={m(msg("Discard draft"))}
            layout={{ padding: 12 }}
          >
            <Icon name="xmark" size={12} color={theme.iconMuted} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

function SectionLabel(props: { readonly title: string }) {
  const theme = useTheme();
  return (
    <Text
      fontSize={12}
      fontWeight="medium"
      color={theme.muted}
      layout={{ paddingLeft: 4, paddingRight: 4 }}
    >
      {props.title}
    </Text>
  );
}

/** A project as its orchestrator and its tickets by state, with a way to file the next ticket. */
export function ProjectTicketsScreen() {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { environmentId, projectId } = useRoute().params as DetailRoutes["ProjectTickets"];
  const splitExpanded = useIsSplitExpanded();
  const project = useAtomValue(projectAtomOrNone(environmentId, projectId));
  const listing = useTicketListing();
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const ticketDrafts = useTicketDrafts();
  const entries = listing.entriesFor([{ environmentId, projectId }]);
  const grouped = useMemo(
    () =>
      groupProjectBoard({
        entries,
        threads: threads.filter(
          (thread) =>
            thread.environmentId === environmentId &&
            thread.projectId === projectId &&
            thread.archivedAt === null,
        ),
        drafts: ticketDrafts.filter(
          (draft) => draft.environmentId === environmentId && draft.projectId === projectId,
        ),
        columns: TICKET_PILL_COLUMNS,
      }),
    [entries, threads, ticketDrafts, environmentId, projectId],
  );
  const fileTarget = listing.scopeFor([{ environmentId, projectId }]);
  const [picked, setPicked] = useState<TicketColumn | null>(null);
  const [delegatedOpen, setDelegatedOpen] = useState(false);
  const [delegatedAll, setDelegatedAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  if (refreshing && !listing.isPending) setRefreshing(false);
  const delegated = orchestratorChildRows(grouped.delegated, delegatedAll);
  const column =
    picked ??
    grouped.columns.find((entry) => entry.tickets.length > 0)?.column ??
    TICKET_PILL_COLUMNS[0]!;
  const tickets = grouped.columns.find((entry) => entry.column === column)?.tickets ?? [];
  const projectTitle = project?.title ?? m(msg("Project"));
  const source = fileTarget === null ? null : ticketSourceName(fileTarget.scope.tracker);
  const subtitle =
    fileTarget === null
      ? listing.isPending
        ? undefined
        : m(msg("No ticket tracker"))
      : source === null
        ? m(msg("Local tickets"))
        : m(msg`Tickets from ${{ source }} · ${{ scope: fileTarget.scope.scope }}`);
  const maxWidth =
    Platform.OS === "android"
      ? ANDROID_READING_MAX_WIDTH
      : splitExpanded
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;
  const orchestratorIdle = m(
    msg`Talk about ${{ project: projectTitle }} as a whole, plan, file tickets`,
  );

  const refresh = () => {
    if (listing.isPending) return;
    setRefreshing(true);
    listing.refresh();
  };
  const openThread = (thread: EnvironmentThreadShell, title: string) =>
    navigation.push("Thread", {
      environmentId: thread.environmentId,
      threadId: thread.id,
      title,
      subtitle: projectTitle,
    });
  const openOrchestrator = () =>
    void openProjectOrchestrator({
      navigation,
      project: { environmentId, projectId, title: projectTitle },
      orchestrator:
        grouped.orchestrator === null
          ? null
          : {
              environmentId: grouped.orchestrator.environmentId,
              threadId: grouped.orchestrator.id,
              title: grouped.orchestrator.title,
            },
    });
  const openTicket = ({ ticket }: Ticket) =>
    navigation.push("Issue", {
      environmentId,
      projectId: ticket.projectId,
      tracker: ticket.tracker,
      host: ticket.host,
      scope: ticket.scope,
      issueKey: ticket.key,
      title: ticket.displayKey,
      url: ticket.url,
    });
  const newTicket = () => {
    if (fileTarget === null) return;
    const { scope } = fileTarget;
    navigation.push("NewTicket", {
      environmentId: fileTarget.environmentId,
      projectId: scope.projectId,
      projectTitle,
      tracker: scope.tracker,
      ...(scope.host === undefined ? {} : { host: scope.host }),
      scope: scope.scope,
    });
  };
  // Blocks are the page's List cells, so each is capped and centred itself.
  const block = (key: string, node: React.ReactNode) => (
    <View key={key} layout={{ alignItems: "center" }}>
      <View layout={{ alignSelf: "stretch", ...(maxWidth === undefined ? {} : { maxWidth }) }}>
        {node}
      </View>
    </View>
  );

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: projectTitle, ...(subtitle === undefined ? {} : { subtitle }) }}
        actions={{
          items: [
            { id: "refresh", title: m(msg("Refresh tickets")), systemImage: "arrow.clockwise" },
          ],
          onSelect: refresh,
        }}
      />
      <ScrollPage
        gap={8}
        paddingTop={8}
        paddingBottom={32}
        paddingHorizontal={16}
        refreshControl={{ refreshing, onRefresh: refresh }}
      >
        {block(
          "orchestrator",
          <View layout={{ paddingBottom: 8 }}>
            <CardRow
              accessibilityTitle={m(msg("Open the project orchestrator"))}
              onPress={openOrchestrator}
              icon={{ name: "bubble.left.and.bubble.right", size: 18 }}
            >
              <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
                {m(msg("Project orchestrator"))}
              </Text>
              {grouped.orchestrator === null ? (
                <Text fontSize={12} color={theme.muted} numberOfLines={2}>
                  {orchestratorIdle}
                </Text>
              ) : (
                <ActivityLine single threads={[grouped.orchestrator]} idle={orchestratorIdle} />
              )}
            </CardRow>
          </View>,
        )}

        {grouped.delegated.length > 0
          ? block(
              "delegated",
              <Pressable
                onPress={() => setDelegatedOpen((open) => !open)}
                layout={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingLeft: 4,
                  paddingRight: 4,
                  paddingBottom: delegatedOpen ? 0 : 8,
                }}
              >
                <Text fontSize={12} fontWeight="medium" color={theme.muted} layout={{ flex: 1 }}>
                  {m(msg("Started by the orchestrator"))}
                </Text>
                <Text fontSize={12} color={theme.muted}>
                  {String(grouped.delegated.length)}
                </Text>
                <Icon
                  name={delegatedOpen ? "chevron.down" : "chevron.right"}
                  size={11}
                  color={theme.iconMuted}
                />
              </Pressable>,
            )
          : null}
        {grouped.delegated.length > 0 && delegatedOpen
          ? delegated.rows.map(({ thread, state }) => {
              const title = orchestratorChildTitle(thread);
              return block(
                `delegated:${thread.id}`,
                <CardRow
                  accessibilityTitle={m(msg`Open thread ${{ title }}`)}
                  onPress={() => openThread(thread, title)}
                >
                  <Text fontSize={14} color={theme.foreground} numberOfLines={2}>
                    {title || m(msg("Untitled thread"))}
                  </Text>
                  <Text fontSize={12} color={childStateColor(theme, state)}>
                    {m(ORCHESTRATOR_CHILD_STATE_LABELS[state])}
                  </Text>
                </CardRow>,
              );
            })
          : null}
        {grouped.delegated.length > 0 && delegatedOpen && (delegated.hidden > 0 || delegatedAll)
          ? block(
              "delegated-more",
              <Pressable
                onPress={() => setDelegatedAll((all) => !all)}
                layout={{ paddingLeft: 4, paddingRight: 4, paddingTop: 4, paddingBottom: 12 }}
              >
                <Text fontSize={12} color={theme.muted}>
                  {delegated.hidden > 0
                    ? m(msg`Show ${{ count: delegated.hidden }} older`)
                    : m(msg("Show fewer"))}
                </Text>
              </Pressable>,
            )
          : null}

        {block(
          "columns",
          <View layout={{ paddingBottom: 8 }}>
            <ChipRow inset={0}>
              {grouped.columns.map((entry) => (
                <ButtonChip
                  key={entry.column}
                  chip={{
                    id: entry.column,
                    label: `${m(TICKET_COLUMN_LABELS[entry.column])} ${entry.tickets.length}`,
                    active: entry.column === column,
                    plain: true,
                    onPress: () => setPicked(entry.column),
                  }}
                />
              ))}
            </ChipRow>
          </View>,
        )}

        {listing.error !== null
          ? block(
              "error",
              <Text fontSize={14} color={theme.danger} numberOfLines={0}>
                {listing.error}
              </Text>,
            )
          : null}

        {tickets.length === 0
          ? block(
              "empty",
              <View layout={{ alignItems: "center", gap: 6, paddingTop: 24, paddingBottom: 24 }}>
                <Text fontSize={16} fontWeight="semibold" color={theme.foreground}>
                  {listing.isPending
                    ? m(msg("Loading tickets…"))
                    : m(msg`Nothing in ${{ column: m(TICKET_COLUMN_LABELS[column]) }}`)}
                </Text>
                {listing.isPending ? null : (
                  <Text fontSize={14} color={theme.muted} numberOfLines={0} textAlign="center">
                    {column === "inProgress"
                      ? m(
                          msg(
                            "Start a conversation on a ready ticket, or ask the orchestrator what to do next.",
                          ),
                        )
                      : m(msg("Tickets show here as they move along the board."))}
                  </Text>
                )}
              </View>,
            )
          : tickets.map((ticket) =>
              block(
                `ticket:${ticket.identity}`,
                <TicketRow
                  ticket={ticket}
                  column={column}
                  onPress={() => openTicket(ticket)}
                  onOpenDraft={(draft) => openDraft(navigation, draft.draftId)}
                />,
              ),
            )}

        {grouped.other.length > 0
          ? block(
              "other",
              <View layout={{ paddingTop: 8 }}>
                <SectionLabel title={m(msg("Other conversations"))} />
              </View>,
            )
          : null}
        {grouped.other.map((thread) =>
          block(
            `other:${thread.id}`,
            <CardRow
              accessibilityTitle={m(msg`Open thread ${{ title: thread.title }}`)}
              onPress={() => openThread(thread, thread.title)}
              icon={{ name: "bubble.left", size: 15, muted: true }}
            >
              <Text fontSize={14} color={theme.foreground} numberOfLines={2}>
                {thread.title || m(msg("Untitled thread"))}
              </Text>
              <ActivityLine single threads={[thread]} idle="" />
            </CardRow>,
          ),
        )}

        {block(
          "new-ticket",
          <View layout={{ gap: 8, paddingTop: 8 }}>
            <Button
              icon="plus"
              label={m(msg("New ticket"))}
              disabled={fileTarget === null}
              onPress={newTicket}
            />
            {fileTarget === null && !listing.isPending ? (
              <Text
                fontSize={12}
                color={theme.muted}
                numberOfLines={0}
                layout={{ paddingLeft: 4, paddingRight: 4 }}
              >
                {m(
                  msg`${{ project: projectTitle }} has no tracker this device can file tickets in.`,
                )}
              </Text>
            ) : null}
          </View>,
        )}
      </ScrollPage>
    </View>
  );
}
