import { useAtomValue } from "@effect/atom-react";
import type { IssueListTarget } from "@t3tools/client-runtime/state/issues";
import { indexTicketListing, unlistedTicketProjects } from "@t3tools/client-runtime/state/tickets";
import { useEffect, useEffectEvent } from "react";

import { useProjects } from "../../state/entities";
import { useIssueList } from "../../state/issues";
import { environmentPresentations } from "../../state/presentation";
import { useWorkspaceEnvironments } from "../../state/workspace";

// Open tickets are the board; closed ones only fill the Done pill.
const OPEN_LIMIT = 100;
const CLOSED_LIMIT = 20;

// Shared by every screen that lists tickets, so a new project reloads the listing once.
let reloadedFor = "";

/** Every connected environment's tickets, read once and shared by each project that shows them. */
export function useTicketListing() {
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const environmentIds = environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        configs.get(environment.environmentId)?.environment.capabilities.issues === true,
    )
    .map((environment) => environment.environmentId)
    .sort((left, right) => left.localeCompare(right));
  const targets: IssueListTarget[] = environmentIds.flatMap((environmentId) => [
    { environmentId, input: { state: "open", limit: OPEN_LIMIT } },
    { environmentId, input: { state: "closed", limit: CLOSED_LIMIT } },
  ]);
  const list = useIssueList(targets);
  const index = indexTicketListing(list.answers);
  // A project added after the listing was read has no tracker in it yet, so New ticket stays off.
  const unlisted = unlistedTicketProjects(index, useProjects(), environmentIds);
  const { isPending } = list;
  const reload = useEffectEvent(() => {
    if (reloadedFor === unlisted) return;
    reloadedFor = unlisted;
    list.reload();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the listing is the server's answer for the projects it knew; a project added since needs it read again, once
  useEffect(() => {
    if (unlisted !== "" && !isPending) reload();
  }, [unlisted, isPending]);
  return {
    ...index,
    isPending,
    error: list.error,
    refresh: list.refresh,
  };
}
