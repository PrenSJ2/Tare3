import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import {
  isSameTicket,
  orchestratorDraftMark,
  ticketConversationPrompt,
  ticketDraftMark,
  ticketReference,
  waitingOrchestratorMark,
  type TicketRef,
} from "@t3tools/client-runtime/state/tickets";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import type { StackNavigationProp } from "nitro-ui-navigation";

import { m as mNow } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import {
  composerDraftsAtom,
  setComposerDraftText,
  setNewChatTarget,
  waitForComposerDraftsLoaded,
} from "../../state/composerDrafts.ts";
import { issues } from "../../state/forge.ts";
import { beginNewChatOnProject, newChatDraftAtom, type NewChatDraft } from "../../state/newChat.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { discardTicketDraft, readTicketDrafts, type TicketDraft } from "../../state/tickets.ts";
import { addTicketThreadMark, readTicketThreadMarks } from "../../state/ticketThreadMarks.ts";
import { alert, confirmAlert } from "../../ui/uikit.ts";

type Navigation = Pick<StackNavigationProp<DetailRoutes>, "push">;

interface ProjectRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
}

const draftKeyOf = (draft: {
  readonly environmentId: string | null;
  readonly threadId: ThreadId;
}) => `${draft.environmentId}:${draft.threadId}`;

/** Pushes the new-thread screen on `draft`, so Back returns to the screen that opened it. */
function showDraft(navigation: Navigation, draft: NewChatDraft) {
  appAtomRegistry.set(newChatDraftAtom, draft);
  navigation.push("NewChat", undefined);
}

/** Opens an unsent draft the composer drafts still hold, by its key. */
export function openDraft(navigation: Navigation, draftKey: string) {
  const current = appAtomRegistry.get(newChatDraftAtom);
  const draft =
    current !== null && draftKeyOf(current) === draftKey
      ? current
      : appAtomRegistry.get(composerDraftsAtom)[draftKey]?.newChat;
  if (draft === undefined) return;
  showDraft(navigation, draft);
}

async function draftsLoaded() {
  try {
    await waitForComposerDraftsLoaded();
    return true;
  } catch {
    alert(mNow(msg("Could not start the conversation")), mNow(msg("Drafts could not be loaded.")));
    return false;
  }
}

/**
 * Opens the project's general conversation: its thread when it has one, the draft that will
 * become it when one is waiting, and otherwise a new draft marked to become it once sent.
 */
export async function openProjectOrchestrator(input: {
  readonly navigation: Navigation;
  readonly project: ProjectRef;
  readonly orchestrator: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly title: string;
  } | null;
}) {
  const { navigation, project } = input;
  if (input.orchestrator !== null) {
    navigation.push("Thread", { ...input.orchestrator, subtitle: project.title });
    return;
  }
  if (!(await draftsLoaded())) return;
  const drafts = appAtomRegistry.get(composerDraftsAtom);
  const current = appAtomRegistry.get(newChatDraftAtom);
  // A draft with nothing typed is not saved, but the one still open is the same draft.
  const waiting = waitingOrchestratorMark(
    readTicketThreadMarks(),
    project,
    (draftId) =>
      drafts[draftId]?.newChat !== undefined ||
      (current !== null &&
        draftKeyOf(current) === draftId &&
        current.projectId === project.projectId),
  );
  if (waiting) {
    openDraft(navigation, waiting.draftId);
    return;
  }
  const draft = beginNewChatOnProject(project);
  await addTicketThreadMark(
    orchestratorDraftMark(project, draftKeyOf(draft), new Date().toISOString()),
  );
  showDraft(navigation, draft);
}

/**
 * Starts a conversation on a ticket: the ticket's unsent draft when one is waiting, and otherwise
 * a new draft in the ticket's project holding the ticket's title and brief, linked to the ticket
 * once it is sent. The ticket moves to In progress on that first send (`TicketThreadMarks`), not
 * now: opening a draft starts nothing.
 */
export async function startTicketConversation(input: {
  readonly navigation: Navigation;
  readonly environmentId: EnvironmentId;
  readonly ticket: TicketRef;
}) {
  const { environmentId, ticket, navigation } = input;
  if (!(await draftsLoaded())) return;
  const waiting = readTicketDrafts().find(
    (draft) => draft.environmentId === environmentId && isSameTicket(draft.issue, ticket),
  );
  if (waiting) {
    openDraft(navigation, waiting.draftId);
    return;
  }
  const detailResult = await executeAtomQuery(
    appAtomRegistry,
    issues.detail({ environmentId, input: ticketReference(ticket) }),
    { reportFailure: false },
  );
  const detail = detailResult._tag === "Success" ? detailResult.value : null;
  const draft = beginNewChatOnProject({ environmentId, projectId: ticket.projectId });
  const draftKey = draftKeyOf(draft);
  setComposerDraftText(draftKey, ticketConversationPrompt({ ...ticket, body: detail?.body }));
  // Saved as an unsent thread at once, so it lists under its ticket before the screen opens.
  setNewChatTarget({ ...draft, environmentId, projectId: ticket.projectId }, { attachments: [] });
  await addTicketThreadMark(
    ticketDraftMark(environmentId, ticket, draftKey, new Date().toISOString()),
  );
  showDraft(navigation, draft);
}

/** Asks before dropping a ticket's unsent draft, as the thread list does for its drafts. */
export async function confirmDiscardTicketDraft(draft: TicketDraft) {
  const confirmed = await confirmAlert({
    title: mNow(msg("Discard draft?")),
    message: mNow(
      msg`“${{ title: `${draft.issue.displayKey} ${draft.issue.title}` }}” will be removed.`,
    ),
    confirmTitle: mNow(msg({ context: "verb, discards a draft" })`Discard`),
    destructive: true,
  });
  if (confirmed) await discardTicketDraft(draft);
}
