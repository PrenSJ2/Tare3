import { useAtomValue } from "@effect/atom-react";
import type { IssueListTarget } from "@t3tools/client-runtime/state/issues";
import { indexTicketListing } from "@t3tools/client-runtime/state/tickets";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { useIssueList } from "~/state/issues";
import { environmentPresentations, environmentSummaries } from "~/state/presentation";

// Open tickets are the board; closed ones only fill the folded Done group.
const OPEN_LIMIT = 100;
const CLOSED_LIMIT = 20;

// Joined, so a config push that changes nothing about issues does not re-key the listing.
const ticketEnvironmentsAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom)
    .filter((environmentId) => configs.get(environmentId)?.environment.capabilities.issues === true)
    .join("\n");
}).pipe(Atom.withLabel("tare3-ticket-environments"));

/** Every connected environment's tickets, read once and shared by each project that shows them. */
export function useTicketListing() {
  const environments = useAtomValue(ticketEnvironmentsAtom);
  const targets: IssueListTarget[] =
    environments === ""
      ? []
      : environments.split("\n").flatMap((id) => {
          const environmentId = id as EnvironmentId;
          return [
            { environmentId, input: { state: "open", limit: OPEN_LIMIT } },
            { environmentId, input: { state: "closed", limit: CLOSED_LIMIT } },
          ];
        });
  const list = useIssueList(targets);
  return {
    ...indexTicketListing(list.answers),
    isPending: list.isPending,
    error: list.error,
    refresh: list.refresh,
  };
}
