import { StackActions, type StackActionType } from "@react-navigation/native";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import {
  isSameTicket,
  ORCHESTRATOR_THREAD_TAG,
  ticketConversationPrompt,
  type TicketRef,
} from "@t3tools/client-runtime/state/tickets";
import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { ThreadTag } from "@t3tools/contracts/threadTags";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { MessageResolver } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { issueEnvironment } from "../../state/issues";
import {
  composerDraftsAtom,
  createNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import {
  addTicketThreadMark,
  discardTicketDraft,
  readTicketDrafts,
  readTicketThreadMarks,
  type TicketDraft,
} from "./ticketThreadMarks";

type Navigation = { readonly dispatch: (action: StackActionType) => void };

const ORCHESTRATOR_TAG = ThreadTag.make(ORCHESTRATOR_THREAD_TAG);

interface ProjectRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
}

export function openDraft(navigation: Navigation, project: ProjectRef, draftKey: string) {
  navigation.dispatch(
    StackActions.push("Thread", {
      draft: {
        requestId: uuidv4(),
        draftId: draftKey,
        environmentId: String(project.environmentId),
        projectId: String(project.projectId),
        title: project.title,
      },
    }),
  );
}

async function draftsLoaded(messages: MessageResolver) {
  try {
    await waitForComposerDraftsLoaded();
    return true;
  } catch {
    Dialog.alert(
      messages(msg("Could not start the conversation")),
      messages(msg("Drafts could not be loaded.")),
    );
    return false;
  }
}

async function newDraft(messages: MessageResolver, project: ProjectRef) {
  return (await draftsLoaded(messages)) ? createNewTaskDraft(project) : null;
}

/**
 * Opens the project's general conversation: its thread when it has one, the draft that will
 * become it when one is waiting, and otherwise a new draft marked to become it once sent.
 */
export async function openProjectOrchestrator(input: {
  readonly navigation: Navigation;
  readonly messages: MessageResolver;
  readonly project: ProjectRef;
  readonly orchestrator: { readonly environmentId: string; readonly threadId: string } | null;
}) {
  const { navigation, project } = input;
  if (input.orchestrator !== null) {
    navigation.dispatch(StackActions.push("Thread", input.orchestrator));
    return;
  }
  const drafts = appAtomRegistry.get(composerDraftsAtom);
  const waiting = readTicketThreadMarks().find(
    (mark) =>
      mark.environmentId === project.environmentId &&
      mark.projectId === project.projectId &&
      mark.tag === ORCHESTRATOR_TAG &&
      mark.threadId === undefined &&
      drafts[mark.draftId] !== undefined,
  );
  if (waiting) {
    openDraft(navigation, project, waiting.draftId);
    return;
  }
  const draftKey = await newDraft(input.messages, project);
  if (draftKey === null) return;
  await addTicketThreadMark({
    environmentId: project.environmentId,
    projectId: project.projectId,
    draftId: draftKey,
    createdAt: new Date().toISOString(),
    tag: ORCHESTRATOR_TAG,
  });
  openDraft(navigation, project, draftKey);
}

/**
 * Starts a conversation on a ticket: the ticket's unsent draft when one is waiting, and otherwise
 * a new draft in the ticket's project holding the ticket's title and brief, linked to the ticket
 * once it is sent. The ticket moves to In progress on that first send (`TicketThreadMarks`), not
 * now: opening a draft starts nothing.
 */
export async function startTicketConversation(input: {
  readonly navigation: Navigation;
  readonly messages: MessageResolver;
  readonly environmentId: EnvironmentId;
  readonly projectTitle: string;
  readonly ticket: TicketRef;
}) {
  const { environmentId, ticket, messages } = input;
  const reference = {
    projectId: ticket.projectId,
    tracker: ticket.tracker,
    host: ticket.host,
    scope: ticket.scope,
    key: ticket.key,
  };
  const project = { environmentId, projectId: ticket.projectId, title: input.projectTitle };
  if (!(await draftsLoaded(messages))) return;
  const waiting = readTicketDrafts().find(
    (draft) => draft.environmentId === environmentId && isSameTicket(draft.issue, ticket),
  );
  if (waiting) {
    openDraft(input.navigation, project, waiting.draftId);
    return;
  }
  const detailResult = await executeAtomQuery(
    appAtomRegistry,
    issueEnvironment.detail({ environmentId, input: reference }),
    { reportFailure: false },
  );
  const detail = detailResult._tag === "Success" ? detailResult.value : null;
  const draftKey = createNewTaskDraft(project);
  setComposerDraftText(draftKey, ticketConversationPrompt({ ...ticket, body: detail?.body }));
  await addTicketThreadMark({
    environmentId,
    projectId: ticket.projectId,
    draftId: draftKey,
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
  openDraft(input.navigation, project, draftKey);
}

/** Asks before dropping a ticket's unsent draft, as the thread list does for its drafts. */
export function confirmDiscardTicketDraft(messages: MessageResolver, draft: TicketDraft) {
  Dialog.alert(
    messages(msg("Discard draft?")),
    messages(
      msg`“${{ title: `${draft.issue.displayKey} ${draft.issue.title}` }}” will be removed.`,
    ),
    [
      { text: messages(msg("Cancel")), style: "cancel" },
      {
        text: messages(msg({ context: "verb, discards a draft" })`Discard`),
        style: "destructive",
        onPress: () => void discardTicketDraft(draft),
      },
    ],
  );
}
