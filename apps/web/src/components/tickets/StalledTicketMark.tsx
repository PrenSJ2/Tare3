import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isTicketStalled, TICKET_STALLED_LABEL } from "@t3tools/client-runtime/state/tickets";
import { useGT, useMessages } from "gt-react";

import { useNowMinute } from "~/hooks/useNowMinute";

import { Badge } from "../ui/badge";

/**
 * Marks a ticket in progress that nothing is moving. Its own component so only the mark follows
 * the clock, not the board or sidebar around it; render it for tickets in progress only.
 */
export function StalledTicketMark(props: { threads: ReadonlyArray<EnvironmentThreadShell> }) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  if (!isTicketStalled({ column: "inProgress", threads: props.threads }, nowMs)) return null;
  return (
    <Badge
      variant="warning"
      size="sm"
      title={gt`No conversation on this ticket is running or waiting on you.`}
    >
      {m(TICKET_STALLED_LABEL)}
    </Badge>
  );
}
