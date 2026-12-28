import {
  groupProjectBoard,
  TICKET_BOARD_COLUMNS,
  TICKET_COLUMN_LABELS,
  ticketStateBesideColumn,
  type TicketColumn,
  type TicketGroup,
} from "@t3tools/client-runtime/state/tickets";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useRouter } from "@tanstack/react-router";
import { MessageSquarePlusIcon, PlusIcon, BotIcon } from "lucide-react";
import { plural, part, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects, useQuietThreadShells } from "~/state/entities";

import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { SidebarInset } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { NewTicketDialog } from "./NewTicketDialog";
import { StalledTicketMark } from "./StalledTicketMark";
import { openProjectOrchestrator, openTicket, startTicketConversation } from "./ticketActions";
import { TICKET_DOT_CLASS_NAME } from "./ticketPresentation";
import { useTicketListing } from "./useTicketListing";

/** A project's tickets as a board, with its orchestrator and a way to file the next ticket. */
export function ProjectBoardPage(props: { environmentId: EnvironmentId; projectId: ProjectId }) {
  const { environmentId, projectId } = props;
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const projectRef = { environmentId, projectId };
  const project = useProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  const listing = useTicketListing();
  const shells = useQuietThreadShells();
  const [creating, setCreating] = useState(false);
  const grouped = groupProjectBoard({
    entries: listing.entriesFor([projectRef]),
    threads: shells.filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.projectId === projectId &&
        thread.archivedAt === null,
    ),
    columns: TICKET_BOARD_COLUMNS,
  });
  const fileTarget = listing.scopeFor([projectRef]);
  const projectName = project?.title ?? gt`Project`;

  const renderCard = (ticket: TicketGroup<EnvironmentThreadShell>, column: TicketColumn) => {
    const label = `${ticket.ticket.displayKey} ${ticket.ticket.title}`;
    const count = ticket.threads.length;
    const ownState = ticketStateBesideColumn(ticket.entry?.state, column);
    return (
      <li key={ticket.identity} className="group/card relative">
        <button
          type="button"
          onClick={() => void openTicket(router, environmentId, ticket.ticket)}
          className="flex w-full flex-col gap-1 rounded-lg border bg-card p-3 pe-9 text-left shadow-xs/5 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="text-xs tabular-nums text-muted-foreground">
            {ticket.ticket.displayKey}
          </span>
          <span className="text-sm leading-snug text-foreground">{ticket.ticket.title}</span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {count > 0
              ? gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} conversation`,
                    other: part`${{ count }} conversations`,
                  },
                )}`
              : (ownState ?? gt`No conversations yet`)}
            {column === "inProgress" && count > 0 ? (
              <StalledTicketMark threads={ticket.threads} />
            ) : null}
          </span>
        </button>
        <span className="absolute top-2 right-2 opacity-0 focus-within:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Start a conversation on ${{ ticket: label }}`}
                onClick={() =>
                  void startTicketConversation({
                    router,
                    environmentId,
                    ticket: ticket.ticket,
                  })
                }
              />
            }
            label={<T>Start a conversation</T>}
          >
            <MessageSquarePlusIcon aria-hidden />
          </SharedTooltipTrigger>
        </span>
      </li>
    );
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("board", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Board breadcrumb`}>
            <WorkspaceBreadcrumbItem>{projectName}</WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page title, a project's tickets by state">Board</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          <div
            className="flex items-center gap-1.5 [-webkit-app-region:no-drag]"
            data-workspace-titlebar-controls
          >
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Refresh tickets`}
              disabled={listing.isPending}
              onClick={listing.refresh}
            >
              <RefreshIcon size="sm" refreshing={listing.isPending} />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void openProjectOrchestrator(router, projectRef)}
            >
              <BotIcon aria-hidden />
              <T>Ask the orchestrator</T>
            </Button>
            <Button size="sm" disabled={fileTarget === null} onClick={() => setCreating(true)}>
              <PlusIcon aria-hidden />
              <T>New ticket</T>
            </Button>
          </div>
        </WorkspacePageHeader>
        {listing.error !== null ? (
          <p className="px-(--workspace-gutter-start) pb-2 text-sm text-destructive-foreground">
            {listing.error}
          </p>
        ) : null}
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-(--workspace-gutter-start) pb-4">
          {grouped.columns.map(({ column, tickets }) => (
            <section
              key={column}
              aria-label={m(TICKET_COLUMN_LABELS[column])}
              className="flex max-w-80 min-w-52 flex-1 basis-0 flex-col rounded-xl bg-muted/40 p-2"
            >
              <h2 className="flex items-center gap-2 px-1 pb-2 text-xs font-medium text-muted-foreground">
                <span
                  aria-hidden
                  className={cn("size-1.5 rounded-full", TICKET_DOT_CLASS_NAME[column])}
                />
                {m(TICKET_COLUMN_LABELS[column])}
                <span className="tabular-nums font-normal">{tickets.length}</span>
              </h2>
              <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
                {tickets.map((ticket) => renderCard(ticket, column))}
              </ul>
            </section>
          ))}
        </div>
        {fileTarget === null && !listing.isPending ? (
          <p className="px-(--workspace-gutter-start) pb-3 text-xs text-muted-foreground">
            <T>
              <Var>{projectName}</Var> has no tracker this machine can file tickets in.
            </T>
          </p>
        ) : null}
      </div>
      {fileTarget !== null ? (
        <NewTicketDialog open={creating} onOpenChange={setCreating} target={fileTarget} />
      ) : null}
    </SidebarInset>
  );
}
