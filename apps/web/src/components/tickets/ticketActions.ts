import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  isOrchestratorThread,
  ORCHESTRATOR_THREAD_TAG,
  ticketConversationPrompt,
  ticketStartState,
  type TicketRef,
} from "@t3tools/client-runtime/state/tickets";
import { ThreadTag, type IssueState, type ScopedProjectRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { createNewThreadHandler } from "~/hooks/useHandleNewThread";
import type { MessageResolver } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readThreadShells } from "~/state/entities";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { addPendingThreadMark, readPendingThreadMarks } from "~/state/pendingThreadMarks";
import { buildThreadRouteParams } from "~/threadRoutes";

import { issuesSearchFromUrl } from "../issue/issuesSearch.logic";

import { toastManager } from "../ui/toast";

const ORCHESTRATOR_TAG = ThreadTag.make(ORCHESTRATOR_THREAD_TAG);

function liveDraft(draftId: string) {
  const session = useComposerDraftStore.getState().getDraftSession(DraftId.make(draftId));
  return session !== null && session.promotedTo == null;
}

/** The project's orchestrator thread, or the draft that will become it. */
export function findProjectOrchestrator(projectRef: ScopedProjectRef) {
  const thread = readThreadShells().find(
    (shell) =>
      shell.environmentId === projectRef.environmentId &&
      shell.projectId === projectRef.projectId &&
      shell.archivedAt === null &&
      isOrchestratorThread(shell),
  );
  if (thread)
    return { kind: "thread" as const, ref: scopeThreadRef(thread.environmentId, thread.id) };
  const pending = readPendingThreadMarks().find(
    (mark) =>
      mark.environmentId === projectRef.environmentId &&
      mark.projectId === projectRef.projectId &&
      mark.tag === ORCHESTRATOR_TAG &&
      liveDraft(mark.draftId),
  );
  return pending ? { kind: "draft" as const, draftId: DraftId.make(pending.draftId) } : null;
}

/** Opens the project's general conversation, starting one when it has none. */
export async function openProjectOrchestrator(router: AnyRouter, projectRef: ScopedProjectRef) {
  const found = findProjectOrchestrator(projectRef);
  if (found?.kind === "thread") {
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(found.ref),
    });
    return;
  }
  if (found?.kind === "draft") {
    await router.navigate({ to: "/draft/$draftId", params: { draftId: found.draftId } });
    return;
  }
  const opened = await createNewThreadHandler(router)(projectRef);
  if (opened === null) return;
  addPendingThreadMark({
    environmentId: projectRef.environmentId,
    projectId: projectRef.projectId,
    threadId: opened.threadId,
    draftId: opened.draftId,
    createdAt: new Date().toISOString(),
    tag: ORCHESTRATOR_TAG,
  });
}

/**
 * Starts a conversation on a ticket: a new thread in the ticket's project whose composer holds the
 * ticket's title and brief, linked to the ticket once it is sent. A ticket still waiting in
 * Backlog or Ready moves to In progress now, since someone has picked it up.
 */
export async function startTicketConversation(input: {
  readonly router: AnyRouter;
  readonly messages: MessageResolver;
  readonly environmentId: ScopedProjectRef["environmentId"];
  readonly ticket: TicketRef;
  /** Where the ticket stands, if known; its detail is read to know where it can move. */
  readonly state: IssueState | null;
}) {
  const { environmentId, ticket, messages } = input;
  const reference = {
    projectId: ticket.projectId,
    tracker: ticket.tracker,
    host: ticket.host,
    scope: ticket.scope,
    key: ticket.key,
  };
  const detailResult = await executeAtomQuery(
    appAtomRegistry,
    issueEnvironment.detail({ environmentId, input: reference }),
    { reportFailure: false },
  );
  const detail = detailResult._tag === "Success" ? detailResult.value : null;
  const projectRef = { environmentId, projectId: ticket.projectId };
  const opened = await createNewThreadHandler(input.router)(projectRef, {
    prompt: ticketConversationPrompt({ ...ticket, body: detail?.body ?? null }),
  });
  if (opened === null) return;
  addPendingThreadMark({
    environmentId,
    projectId: ticket.projectId,
    threadId: opened.threadId,
    draftId: opened.draftId,
    createdAt: new Date().toISOString(),
    issue: {
      tracker: ticket.tracker,
      host: ticket.host,
      scope: ticket.scope,
      key: ticket.key,
      projectId: ticket.projectId,
      url: ticket.url,
      displayKey: ticket.displayKey,
      title: ticket.title,
    },
  });
  const state = detail?.state ?? input.state;
  const next = detail && state ? ticketStartState(state, detail.states) : null;
  if (next === null) return;
  const moved = await runAtomCommand(
    appAtomRegistry,
    issueEnvironment.setState,
    { environmentId, input: { ...reference, state: next } },
    { reportFailure: false },
  );
  if (moved._tag === "Failure") {
    toastManager.add({
      type: "error",
      title: messages(msg`Could not move the ticket to ${{ state: next }}`),
    });
    return;
  }
  refreshIssueLists(environmentId);
}

/** Opens a ticket on the Issues page, with its detail beside the list. */
export function openTicket(
  router: AnyRouter,
  environmentId: ScopedProjectRef["environmentId"],
  ticket: TicketRef,
) {
  return router.navigate({
    to: "/issues",
    search: issuesSearchFromUrl({
      status: "all",
      selectedEnvironmentId: environmentId,
      selectedProjectId: ticket.projectId,
      selectedHost: ticket.host,
      tracker: ticket.tracker,
      scope: ticket.scope,
      key: ticket.key,
    }),
  });
}

/** Opens a project's ticket board. */
export function openProjectBoard(
  router: AnyRouter,
  projectRef:
    | ScopedProjectRef
    | {
        readonly environmentId: ScopedProjectRef["environmentId"];
        readonly id: ScopedProjectRef["projectId"];
      },
) {
  const ref =
    "id" in projectRef
      ? { environmentId: projectRef.environmentId, projectId: projectRef.id }
      : projectRef;
  return router.navigate({
    to: "/board/$environmentId/$projectId",
    params: { environmentId: ref.environmentId, projectId: ref.projectId },
  });
}
