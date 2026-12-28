import { useAtomValue } from "@effect/atom-react";
import { finishThreadMark } from "@t3tools/client-runtime/state/ticket-thread-marks";
import {
  createTicketListingReloadGate,
  indexTicketListing,
  ticketListingTargets,
  unlistedTicketProjects,
  waitingTicketDrafts,
  type DraftThreadMark,
} from "@t3tools/client-runtime/state/tickets";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { useEffect, useEffectEvent, useMemo } from "react";

import { m as mNow, useMessages } from "../i18n/messages.ts";
import { alert } from "../ui/uikit.ts";
import { clearDraftAttachments, draftAttachmentsAtom } from "./composerAttachments.ts";
import { clearComposerDraft, composerDraftsAtom, forgetNewChatTarget } from "./composerDrafts.ts";
import { forgeEnvironmentsAtom, formatQueryError, issues, mergedIssueLists } from "./forge.ts";
import { preferencesAtom } from "./preferences.ts";
import { appAtomRegistry } from "./registry.ts";
import { removeTicketThreadMark } from "./ticketThreadMarks.ts";
import { environmentProjects, threadEnvironment } from "./threads.ts";

/** Tare3: the Chats tab opens on projects and their tickets unless turned off in Labs. */
export function useTicketsHomeEnabled(): boolean {
  return useAtomValue(preferencesAtom, (preferences) => preferences.ticketsHomeEnabled);
}

// Shared by every screen that lists tickets, so a new project reloads the listing once.
const shouldReload = createTicketListingReloadGate();

/** Every connected environment's tickets, read once and shared by each project that shows them. */
export function useTicketListing() {
  const m = useMessages();
  const environments = useAtomValue(forgeEnvironmentsAtom);
  const environmentIds = environments
    .filter((environment) => environment.connected && environment.issues)
    .map((environment) => environment.environmentId)
    .sort((left, right) => left.localeCompare(right));
  const targets = ticketListingTargets(environmentIds);
  const list = useAtomValue(mergedIssueLists.atom(targets));
  const index = useMemo(() => indexTicketListing(list.answers), [list.answers]);
  // A project added after the listing was read has no tracker in it yet, so New ticket stays off.
  const unlisted = unlistedTicketProjects(
    index,
    useAtomValue(environmentProjects.projectsAtom),
    environmentIds,
  );
  const { isPending } = list;
  const reload = useEffectEvent(() => {
    if (shouldReload(unlisted)) {
      mergedIssueLists.refresh(appAtomRegistry, ticketListingTargets(environmentIds), "background");
    }
  });
  // The listing is the server's answer for the projects it knew; one added since needs it read
  // again, once.
  useEffect(() => {
    if (unlisted !== "" && !isPending) reload();
  }, [unlisted, isPending]);
  return {
    ...index,
    isPending,
    error: list.failure === null ? null : formatQueryError(list.failure, m),
    refresh: () => mergedIssueLists.refresh(appAtomRegistry, targets, "manual"),
  };
}

/** An unsent draft started on a ticket, still in the project it was started in. */
export type TicketDraft = DraftThreadMark & {
  readonly issue: NonNullable<DraftThreadMark["issue"]>;
};

const NO_TICKET_DRAFTS: ReadonlyArray<TicketDraft> = [];

// Compared by mark, so typing in a draft does not redraw the screens that list it. A draft
// emptied by hand or discarded from the thread list is not waiting.
const ticketDraftsAtom = Atom.make((get): ReadonlyArray<TicketDraft> => {
  const drafts = get(composerDraftsAtom);
  const waiting = waitingTicketDrafts(get(preferencesAtom).ticketThreadMarks, (mark) => {
    const draft = mark.threadId === undefined ? drafts[mark.draftId] : undefined;
    if (draft?.newChat === undefined) return null;
    return draft.text.trim().length > 0 || get(draftAttachmentsAtom(mark.draftId)).length > 0
      ? draft.newChat
      : null;
  });
  return waiting.length === 0 ? NO_TICKET_DRAFTS : waiting;
}).pipe(
  Atom.withEquality(
    (a: ReadonlyArray<TicketDraft>, b: ReadonlyArray<TicketDraft>) =>
      a.length === b.length && a.every((mark, index) => mark === b[index]),
  ),
  Atom.withLabel("nitro:ticket-drafts"),
);

/** Read once the composer drafts have loaded; before that it finds none. */
export function readTicketDrafts(): ReadonlyArray<TicketDraft> {
  return appAtomRegistry.get(ticketDraftsAtom);
}

/** The drafts started on tickets that are still drafts, each listed under its ticket. */
export function useTicketDrafts(): ReadonlyArray<TicketDraft> {
  return useAtomValue(ticketDraftsAtom);
}

/** Drops a ticket's unsent draft and its tie to the ticket. */
export function discardTicketDraft(draft: TicketDraft) {
  clearComposerDraft(draft.draftId);
  forgetNewChatTarget(draft.draftId);
  clearDraftAttachments(draft.draftId, draft.environmentId);
  return removeTicketThreadMark(draft);
}

/**
 * Once a marked draft's first send has created its thread: tags it or links it to its ticket,
 * and moves the ticket to In progress now that a message has been sent on it. Returns false when
 * the tag or link did not take, so the mark stays and is tried again.
 */
export async function finishTicketThreadMark(
  mark: DraftThreadMark,
  threadId: ThreadId,
): Promise<boolean> {
  const outcome = await finishThreadMark(
    appAtomRegistry,
    {
      setTag: threadEnvironment.setTag,
      linkIssue: threadEnvironment.linkIssue,
      detail: issues.detail,
      setState: issues.setState,
    },
    { ...mark, threadId },
  );
  if (!outcome.applied) return false;
  if (outcome.startedAs !== null && !outcome.moved) {
    alert(
      mNow(msg`Could not move the ticket to ${{ state: outcome.startedAs }}`),
      outcome.moveFailure instanceof Error ? outcome.moveFailure.message : "",
    );
  }
  if (mark.issue !== undefined) {
    mergedIssueLists.refreshEnvironment(appAtomRegistry, mark.environmentId);
  }
  return true;
}
