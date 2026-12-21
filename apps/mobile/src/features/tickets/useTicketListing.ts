import { useAtomValue } from "@effect/atom-react";
import type { IssueListTarget } from "@t3tools/client-runtime/state/issues";
import { indexTicketListing } from "@t3tools/client-runtime/state/tickets";

import { useIssueList } from "../../state/issues";
import { environmentPresentations } from "../../state/presentation";
import { useWorkspaceEnvironments } from "../../state/workspace";

// Open tickets are the board; closed ones only fill the Done pill.
const OPEN_LIMIT = 100;
const CLOSED_LIMIT = 20;

/** Every connected environment's tickets, read once and shared by each project that shows them. */
export function useTicketListing() {
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const targets: IssueListTarget[] = environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        configs.get(environment.environmentId)?.environment.capabilities.issues === true,
    )
    .map((environment) => environment.environmentId)
    .sort((left, right) => left.localeCompare(right))
    .flatMap((environmentId) => [
      { environmentId, input: { state: "open", limit: OPEN_LIMIT } },
      { environmentId, input: { state: "closed", limit: CLOSED_LIMIT } },
    ]);
  const list = useIssueList(targets);
  return {
    ...indexTicketListing(list.answers),
    isPending: list.isPending,
    error: list.error,
    refresh: list.refresh,
  };
}
