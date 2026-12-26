import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  applyThreadMark,
  isOrchestratorThread,
  ORCHESTRATOR_THREAD_TAG,
  ticketConversationPrompt,
  type PendingThreadMark,
  type TicketRef,
} from "@t3tools/client-runtime/state/tickets";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScopedProjectRef } from "@t3tools/contracts/environment";
import { threadIssueKeyOf, type ThreadIssueKey } from "@t3tools/contracts/issue";
import { ThreadTag } from "@t3tools/contracts/threadTags";
import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { createNewThreadHandler } from "~/hooks/useHandleNewThread";
import type { MessageResolver } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readThreadShells } from "~/state/entities";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { addPendingThreadMark, readPendingThreadMarks } from "~/state/pendingThreadMarks";
import { threadEnvironment } from "~/state/threads";
import { buildThreadRouteParams } from "~/threadRoutes";

import { issuesSearchFromUrl } from "../issue/issuesSearch.logic";

import { toastManager } from "../ui/toast";

const ORCHESTRATOR_TAG = ThreadTag.make(ORCHESTRATOR_THREAD_TAG);

/**
 * The orchestrator's draft and each ticket's are kept apart from the project's ordinary draft, so
 * New thread never opens an empty one of them and turns it into a plain conversation.
 */
const ORCHESTRATOR_DRAFT_SLOT = "tare:orchestrator";
const ticketDraftSlot = (ticket: ThreadIssueKey) => `tare:ticket:${threadIssueKeyOf(ticket)}`;

/**
 * Moves each marked draft that has no slot into its own. A draft marked before slots existed sits
 * in the project's ordinary slot, where New thread would open an empty one and send it as the
 * orchestrator or as the ticket's. A slot another draft already holds is left alone.
 */
export function slotMarkedDrafts(marks: ReadonlyArray<PendingThreadMark>) {
  const store = useComposerDraftStore.getState();
  for (const mark of marks) {
    const slot =
      mark.tag === ORCHESTRATOR_TAG
        ? ORCHESTRATOR_DRAFT_SLOT
        : mark.issue === undefined
          ? null
          : ticketDraftSlot(mark.issue);
    if (slot === null) continue;
    const draftId = DraftId.make(mark.draftId);
    const session = store.getDraftSession(draftId);
    if (session === null || session.promotedTo != null || session.slot !== undefined) continue;
    if (store.getDraftSessionByLogicalProjectKey(session.logicalProjectKey, undefined, slot)) {
      continue;
    }
    store.setLogicalProjectDraftThreadId(
      session.logicalProjectKey,
      { environmentId: session.environmentId, projectId: session.projectId },
      draftId,
      { slot },
    );
  }
}

function liveDraft(draftId: string) {
  const session = useComposerDraftStore.getState().getDraftSession(DraftId.make(draftId));
  return session !== null && session.promotedTo == null;
}

/** The project's orchestrator thread, or the draft that will become it. */
function findProjectOrchestrator(projectRef: ScopedProjectRef) {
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
  const opened = await createNewThreadHandler(router)(projectRef, {
    slot: ORCHESTRATOR_DRAFT_SLOT,
  });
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
 * Starts a conversation on a ticket: a draft in the ticket's project whose composer holds the
 * ticket's title and brief. The draft is the ticket's at once, so it shows under the ticket; the
 * server link, and the ticket's move to In progress, wait for its first send (`finishThreadMark`).
 */
export async function startTicketConversation(input: {
  readonly router: AnyRouter;
  readonly environmentId: ScopedProjectRef["environmentId"];
  readonly ticket: TicketRef;
}) {
  const { environmentId, ticket } = input;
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
    slot: ticketDraftSlot(ticket),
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
}

/**
 * Once a marked draft's first send has created its thread: tags it or links it to its ticket,
 * and moves the ticket to In progress now that a message has been sent on it. Returns false when
 * the tag or link did not take, so the mark stays and is tried again. A failure is reported by
 * the command itself.
 */
export async function finishThreadMark(
  mark: Pick<PendingThreadMark, "tag" | "issue"> & {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  },
  messages: MessageResolver,
): Promise<boolean> {
  const { environmentId, threadId } = mark;
  const outcome = await applyThreadMark(mark, {
    setTag: async (tag) =>
      (
        await runAtomCommand(appAtomRegistry, threadEnvironment.setTag, {
          environmentId,
          input: { threadId, tag, tagged: true },
        })
      )._tag !== "Failure",
    linkIssue: async (issue) =>
      (
        await runAtomCommand(appAtomRegistry, threadEnvironment.linkIssue, {
          environmentId,
          input: { threadId, ...issue, source: "manual" },
        })
      )._tag !== "Failure",
    readTicket: async (issue) => {
      const result = await executeAtomQuery(
        appAtomRegistry,
        issueEnvironment.detail({ environmentId, input: ticketReference(issue) }),
        { reportFailure: false },
      );
      return result._tag === "Success"
        ? { state: result.value.state, states: result.value.states }
        : null;
    },
    moveTicket: async (issue, state) =>
      (
        await runAtomCommand(
          appAtomRegistry,
          issueEnvironment.setState,
          { environmentId, input: { ...ticketReference(issue), state } },
          { reportFailure: false },
        )
      )._tag !== "Failure",
  });
  if (!outcome.applied) return false;
  if (outcome.startedAs !== null && !outcome.moved) {
    toastManager.add({
      type: "error",
      title: messages(msg`Could not move the ticket to ${{ state: outcome.startedAs }}`),
    });
  }
  if (mark.issue !== undefined) refreshIssueLists(environmentId);
  return true;
}

function ticketReference(ticket: Omit<TicketRef, "url" | "displayKey" | "title">) {
  const { projectId, tracker, host, scope, key } = ticket;
  return { projectId, tracker, host, scope, key };
}

/**
 * Opens a ticket on the Issues page, with its detail beside the list. The list is narrowed to the
 * ticket's own project: the reader came from that project's folder, not from every project's.
 */
export function openTicket(
  router: AnyRouter,
  environmentId: ScopedProjectRef["environmentId"],
  ticket: TicketRef,
) {
  return router.navigate({
    to: "/issues",
    search: issuesSearchFromUrl({
      status: "all",
      projectId: ticket.projectId,
      environmentId,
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
