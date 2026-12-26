import { useAtomValue } from "@effect/atom-react";
import type { IssueListTarget } from "@t3tools/client-runtime/state/issues";
import { indexTicketListing } from "@t3tools/client-runtime/state/tickets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";

import { useProjects } from "~/state/entities";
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

// Shared by every folder that lists tickets, so a new project reloads the listing once.
let reloadedFor = "";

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
  const index = indexTicketListing(list.answers);
  // A project added after the listing was read has no tracker in it yet, so New ticket stays off.
  const unlisted = useProjects()
    .filter(
      (project) =>
        environments.split("\n").includes(project.environmentId) &&
        index.scopeFor([{ environmentId: project.environmentId, projectId: project.id }]) === null,
    )
    .map((project) => `${project.environmentId}:${project.id}`)
    .join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the listing is the server's answer for the projects it knew; a project added since needs it read again, once
  useEffect(() => {
    if (unlisted === "" || list.isPending || reloadedFor === unlisted) return;
    reloadedFor = unlisted;
    list.reload();
  }, [unlisted, list]);
  return {
    ...index,
    isPending: list.isPending,
    error: list.error,
    refresh: list.refresh,
  };
}
