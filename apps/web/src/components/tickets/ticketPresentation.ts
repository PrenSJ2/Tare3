import type { TicketColumn } from "@t3tools/client-runtime/state/tickets";

export const TICKET_DOT_CLASS_NAME: Record<TicketColumn, string> = {
  backlog: "border border-sidebar-muted-foreground/70",
  ready: "bg-warning",
  inProgress: "bg-info",
  review: "bg-success",
  done: "bg-sidebar-muted-foreground/50",
};
