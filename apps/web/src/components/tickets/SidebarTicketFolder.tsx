import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  groupProjectTickets,
  isOrchestratorThread,
  ORCHESTRATOR_CHILD_STATE_LABELS,
  orchestratorChildren,
  orchestratorChildRows,
  orchestratorChildState,
  orchestratorChildTitle,
  TICKET_COLUMN_LABELS,
  type OrchestratorChildState,
  type TicketColumn,
  type TicketGroup,
} from "@t3tools/client-runtime/state/tickets";
import { useRouter } from "@tanstack/react-router";
import {
  ChevronDownIcon,
  MessageSquarePlusIcon,
  BotIcon,
  SquarePenIcon,
  TicketIcon,
} from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  openProjectBoard,
  openProjectOrchestrator,
  openTicket,
  startTicketConversation,
} from "./ticketActions";
import { StalledTicketMark } from "./StalledTicketMark";
import { TICKET_DOT_CLASS_NAME } from "./ticketPresentation";
import { useTicketDrafts, type TicketDraft } from "./useTicketDrafts";
import { useTicketListing } from "./useTicketListing";

const TOGGLED_KEY = "tare3:sidebar:toggled-tickets:v1";
const ToggledKeys = Schema.Array(Schema.String);
const NO_KEYS: ReadonlyArray<string> = [];

const ROW_CLASS_NAME =
  "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-(--sidebar-row-content-inset) text-left text-sm outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

const CHILD_DOT_CLASS_NAME: Record<OrchestratorChildState, string> = {
  needsYou: "bg-warning",
  working: "bg-info",
  stopped: "bg-destructive",
  reported: "bg-sidebar-muted-foreground/50",
};

function threadKeyOf(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/**
 * A project folder drawn as its ticket board: the orchestrator first, then each ticket by where it
 * stands with its conversations under it, and the conversations tied to no ticket last.
 */
export function SidebarTicketFolder(props: {
  group: SidebarProjectSnapshot;
  folderRow: string;
  /** The folder's live conversations, in sidebar order. */
  threads: readonly EnvironmentThreadShell[];
  /** Every conversation of the folder's projects, wherever the sidebar lists it. */
  projectThreads: readonly EnvironmentThreadShell[];
  routeThreadKey: string | null;
  renderThreadRow: (thread: EnvironmentThreadShell) => ReactNode;
}) {
  const { group, folderRow, routeThreadKey } = props;
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const listing = useTicketListing();
  const ticketDrafts = useTicketDrafts();
  const routeTarget = useThreadRouteTarget();
  const routeDraftId = routeTarget?.kind === "draft" ? routeTarget.draftId : null;
  const [toggled, setToggled] = useLocalStorage(TOGGLED_KEY, NO_KEYS, ToggledKeys);
  const inFolder = (ref: { environmentId: string; projectId: string }) =>
    group.memberProjectRefs.some(
      (member) => member.environmentId === ref.environmentId && member.projectId === ref.projectId,
    );
  const projectRef = { environmentId: group.environmentId, projectId: group.id };
  const orchestrator =
    props.threads.find(isOrchestratorThread) ??
    props.projectThreads.find(
      (thread) =>
        thread.archivedAt === null &&
        isOrchestratorThread(thread) &&
        group.memberProjectRefs.some(
          (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
        ),
    ) ??
    null;
  // What the orchestrator started lives inside it and is in no thread list, so it is filed here.
  const children = orchestratorChildren(orchestrator, props.projectThreads);
  const childKeys = new Set(children.map(threadKeyOf));
  const grouped = groupProjectTickets({
    entries: listing.entriesFor(group.memberProjectRefs),
    threads: props.threads,
    drafts: ticketDrafts.filter(inFolder),
    delegated: {
      threads: children,
      live: (thread) => orchestratorChildState(thread) !== "reported",
    },
  });
  const toggleKey = (key: string) => `${group.projectKey}\u0000${key}`;
  const isToggled = (key: string) => toggled.includes(toggleKey(key));
  const toggle = (key: string) => {
    const full = toggleKey(key);
    setToggled((current) =>
      current.includes(full) ? current.filter((k) => k !== full) : [...current, full].slice(-500),
    );
  };
  const holdsRoute = (
    threads: readonly EnvironmentThreadShell[],
    drafts: readonly TicketDraft[] = [],
  ) =>
    (routeThreadKey !== null && threads.some((thread) => threadKeyOf(thread) === routeThreadKey)) ||
    (routeDraftId !== null && drafts.some((draft) => draft.draftId === routeDraftId));

  const renderChild = (
    thread: EnvironmentThreadShell,
    state: OrchestratorChildState,
    parentRow: string,
  ) => {
    const key = threadKeyOf(thread);
    const active = key === routeThreadKey;
    return (
      <li key={`${parentRow}:${key}`} className="list-none ps-6">
        <button
          type="button"
          data-sidebar-row={`${parentRow}:${key}`}
          data-sidebar-parent={parentRow}
          aria-current={active ? "page" : undefined}
          onClick={() =>
            void router.navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
            })
          }
          className={cn(
            ROW_CLASS_NAME,
            active
              ? "bg-sidebar-row-active text-sidebar-foreground"
              : state === "reported"
                ? "text-sidebar-muted-foreground"
                : "text-sidebar-foreground/85",
          )}
        >
          <span
            aria-hidden
            className={cn("size-1.5 shrink-0 rounded-full", CHILD_DOT_CLASS_NAME[state])}
          />
          <span className="min-w-0 flex-1 truncate">{orchestratorChildTitle(thread)}</span>
          <span className="shrink-0 text-xs text-sidebar-muted-foreground">
            {m(ORCHESTRATOR_CHILD_STATE_LABELS[state])}
          </span>
        </button>
      </li>
    );
  };

  const drawn = new Set<string>();
  const renderTicket = (
    ticket: TicketGroup<EnvironmentThreadShell, TicketDraft>,
    column: TicketColumn,
  ) => {
    const rowId = `${folderRow}:ticket:${ticket.identity.replaceAll("\u0000", ":")}`;
    const hasThreads = ticket.threads.length > 0 || ticket.drafts.length > 0;
    // A ticket being worked on, or with a draft waiting to be sent, shows its conversations; the
    // rest wait to be opened.
    const openByDefault =
      hasThreads && (column === "inProgress" || column === "review" || ticket.drafts.length > 0);
    const expanded =
      hasThreads &&
      (openByDefault !== isToggled(ticket.identity) || holdsRoute(ticket.threads, ticket.drafts));
    const environmentId =
      group.memberProjectRefs.find((ref) => ref.projectId === ticket.ticket.projectId)
        ?.environmentId ?? group.environmentId;
    const start = () =>
      void startTicketConversation({
        router,
        environmentId,
        ticket: ticket.ticket,
      });
    const label = `${ticket.ticket.displayKey} ${ticket.ticket.title}`;
    const out: ReactNode[] = [
      <li key={rowId} className="group/ticket relative list-none ps-3">
        <button
          type="button"
          data-sidebar-row={rowId}
          data-sidebar-parent={folderRow}
          aria-expanded={hasThreads ? expanded : undefined}
          onClick={() =>
            hasThreads
              ? toggle(ticket.identity)
              : void openTicket(router, environmentId, ticket.ticket)
          }
          className={cn(
            ROW_CLASS_NAME,
            // Room for the row's actions only while they show, so a title is not cut short.
            "text-sidebar-foreground/85 group-focus-within/ticket:pe-14 group-hover/ticket:pe-14 pointer-coarse:pe-14",
          )}
        >
          <span
            aria-hidden
            className={cn("size-1.5 shrink-0 rounded-full", TICKET_DOT_CLASS_NAME[column])}
          />
          <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground">
            {ticket.ticket.displayKey}
          </span>
          <span className="min-w-0 flex-1 truncate">{ticket.ticket.title}</span>
          {column === "inProgress" && ticket.threads.length > 0 ? (
            <StalledTicketMark threads={ticket.threads} />
          ) : null}
          {hasThreads ? (
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
                !expanded && "-rotate-90",
              )}
            />
          ) : null}
        </button>
        <span className="absolute inset-y-0 right-5 flex items-center gap-0.5 opacity-0 focus-within:opacity-100 group-hover/ticket:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Open ${{ ticket: label }}`}
                onClick={() => void openTicket(router, environmentId, ticket.ticket)}
              />
            }
            label={<T>Open ticket</T>}
          >
            <TicketIcon aria-hidden />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Start a conversation on ${{ ticket: label }}`}
                onClick={start}
              />
            }
            label={
              <T>
                Start a conversation on <Var>{ticket.ticket.displayKey}</Var>
              </T>
            }
          >
            <MessageSquarePlusIcon aria-hidden />
          </SharedTooltipTrigger>
        </span>
      </li>,
    ];
    if (expanded) {
      for (const draft of ticket.drafts) {
        const active = draft.draftId === routeDraftId;
        out.push(
          <li key={`${rowId}:draft:${draft.draftId}`} className="list-none ps-6">
            <button
              type="button"
              data-sidebar-row={`${rowId}:draft:${draft.draftId}`}
              data-sidebar-parent={rowId}
              aria-current={active ? "page" : undefined}
              onClick={() =>
                void router.navigate({
                  to: "/draft/$draftId",
                  params: { draftId: draft.draftId },
                })
              }
              className={cn(
                ROW_CLASS_NAME,
                active
                  ? "bg-sidebar-row-active text-sidebar-foreground"
                  : "text-sidebar-muted-foreground",
              )}
            >
              <SquarePenIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                <T>Unsent draft</T>
              </span>
            </button>
          </li>,
        );
      }
      for (const thread of ticket.threads) {
        // A conversation on two tickets is listed under the first; a row can be drawn once.
        const key = threadKeyOf(thread);
        if (drawn.has(key)) continue;
        drawn.add(key);
        if (childKeys.has(key)) {
          out.push(renderChild(thread, orchestratorChildState(thread), rowId));
          continue;
        }
        out.push(
          <li key={`${rowId}:${threadKeyOf(thread)}`} className="list-none ps-6">
            <ul>{props.renderThreadRow(thread)}</ul>
          </li>,
        );
      }
    }
    return out;
  };

  const rows: ReactNode[] = [];
  const orchestratorActive = orchestrator !== null && threadKeyOf(orchestrator) === routeThreadKey;
  rows.push(
    <li key="orchestrator" className="list-none ps-3">
      <button
        type="button"
        data-sidebar-row={`${folderRow}:orchestrator`}
        data-sidebar-parent={folderRow}
        aria-current={orchestratorActive ? "page" : undefined}
        onClick={() => void openProjectOrchestrator(router, projectRef)}
        className={cn(
          ROW_CLASS_NAME,
          orchestratorActive
            ? "bg-sidebar-row-active text-sidebar-foreground"
            : "text-sidebar-foreground/85",
        )}
      >
        <BotIcon aria-hidden className="size-3.5 shrink-0 text-info" />
        <span className="min-w-0 flex-1 truncate">
          <T context="the project's general conversation">Orchestrator</T>
        </span>
        {orchestrator === null ? (
          <span className="shrink-0 text-xs text-sidebar-muted-foreground">
            <T context="starts the orchestrator conversation">Start</T>
          </span>
        ) : null}
      </button>
    </li>,
  );

  if (grouped.delegated.length > 0) {
    const delegatedRow = `${folderRow}:delegated`;
    const expanded = isToggled("delegated") || holdsRoute(grouped.delegated);
    const { rows: childRows, hidden } = orchestratorChildRows(
      grouped.delegated,
      isToggled("delegated-all"),
    );
    rows.push(
      <li key="delegated" className="list-none ps-6">
        <CollapsibleSectionHeader
          data-sidebar-row={delegatedRow}
          data-sidebar-parent={folderRow}
          expanded={expanded}
          onClick={() => toggle("delegated")}
          accessory={<span className="font-normal tabular-nums">{grouped.delegated.length}</span>}
        >
          {gt`Started by the orchestrator`}
        </CollapsibleSectionHeader>
      </li>,
    );
    if (expanded) {
      for (const { thread, state } of childRows) {
        rows.push(renderChild(thread, state, delegatedRow));
      }
      if (hidden > 0 || isToggled("delegated-all")) {
        rows.push(
          <li key="delegated-more" className="list-none ps-6">
            <button
              type="button"
              data-sidebar-row={`${delegatedRow}:more`}
              data-sidebar-parent={delegatedRow}
              onClick={() => toggle("delegated-all")}
              className={cn(ROW_CLASS_NAME, "text-xs text-sidebar-muted-foreground")}
            >
              {hidden > 0 ? gt`Show ${{ count: hidden }} older` : gt`Show fewer`}
            </button>
          </li>,
        );
      }
    }
  }

  // tare: a project with nothing filed yet says where its first ticket goes.
  const hasTickets = grouped.columns.some(({ tickets }) => tickets.length > 0);
  if (!hasTickets && !listing.isPending && listing.scopeFor(group.memberProjectRefs) !== null) {
    rows.push(
      <li key="no-tickets" className="list-none ps-3">
        <button
          type="button"
          data-sidebar-row={`${folderRow}:no-tickets`}
          data-sidebar-parent={folderRow}
          onClick={() => void openProjectBoard(router, projectRef)}
          className={cn(ROW_CLASS_NAME, "text-sidebar-muted-foreground")}
        >
          <TicketIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            <T>No tickets yet. File one on the board</T>
          </span>
        </button>
      </li>,
    );
  }

  for (const { column, tickets } of grouped.columns) {
    if (tickets.length === 0) continue;
    const columnKey = `column:${column}`;
    // Done starts folded; the rest start open. A toggle flips the default.
    const expanded =
      (column !== "done") !== isToggled(columnKey) ||
      tickets.some((t) => holdsRoute(t.threads, t.drafts));
    rows.push(
      <li key={columnKey} className="list-none ps-4">
        <CollapsibleSectionHeader
          data-sidebar-row={`${folderRow}:${columnKey}`}
          data-sidebar-parent={folderRow}
          expanded={expanded}
          onClick={() => toggle(columnKey)}
          accessory={<span className="font-normal tabular-nums">{tickets.length}</span>}
        >
          {m(TICKET_COLUMN_LABELS[column])}
        </CollapsibleSectionHeader>
      </li>,
    );
    if (!expanded) continue;
    for (const ticket of tickets) {
      rows.push(...renderTicket(ticket, column));
    }
  }

  if (grouped.other.length > 0) {
    const expanded = !isToggled("other") || holdsRoute(grouped.other);
    rows.push(
      <li key="other" className="list-none ps-4">
        <CollapsibleSectionHeader
          data-sidebar-row={`${folderRow}:other`}
          data-sidebar-parent={folderRow}
          expanded={expanded}
          onClick={() => toggle("other")}
          accessory={<span className="font-normal tabular-nums">{grouped.other.length}</span>}
        >
          {gt`Other conversations`}
        </CollapsibleSectionHeader>
      </li>,
    );
    if (expanded) for (const thread of grouped.other) rows.push(props.renderThreadRow(thread));
  }
  return rows;
}
