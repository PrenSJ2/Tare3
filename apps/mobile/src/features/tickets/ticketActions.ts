import { StackActions, type StackActionType } from "@react-navigation/native";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ORCHESTRATOR_THREAD_TAG,
  ticketConversationPrompt,
  ticketStartState,
  type TicketRef,
} from "@t3tools/client-runtime/state/tickets";
import { ThreadTag, type EnvironmentId, type IssueState, type ProjectId } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { MessageResolver } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { issueEnvironment, refreshIssueLists } from "../../state/issues";
import {
  composerDraftsAtom,
  createNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { addTicketThreadMark, readTicketThreadMarks } from "./ticketThreadMarks";

type Navigation = { readonly dispatch: (action: StackActionType) => void };

const ORCHESTRATOR_TAG = ThreadTag.make(ORCHESTRATOR_THREAD_TAG);

interface ProjectRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
}

function openDraft(navigation: Navigation, project: ProjectRef, draftKey: string) {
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

async function newDraft(messages: MessageResolver, project: ProjectRef) {
  try {
    await waitForComposerDraftsLoaded();
  } catch {
    Dialog.alert(
      messages(msg("Could not start the conversation")),
      messages(msg("Drafts could not be loaded.")),
    );
    return null;
  }
  return createNewTaskDraft(project);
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
 * Starts a conversation on a ticket: a new draft in the ticket's project holding the ticket's
 * title and brief, linked to the ticket once it is sent. A ticket still waiting in Backlog or
 * Ready moves to In progress now, since someone has picked it up.
 */
export async function startTicketConversation(input: {
  readonly navigation: Navigation;
  readonly messages: MessageResolver;
  readonly environmentId: EnvironmentId;
  readonly projectTitle: string;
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
  const project = { environmentId, projectId: ticket.projectId, title: input.projectTitle };
  const draftKey = await newDraft(messages, project);
  if (draftKey === null) return;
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
    const failure = squashAtomCommandFailure(moved);
    Dialog.alert(
      messages(msg`Could not move the ticket to ${{ state: next }}`),
      failure instanceof Error ? failure.message : undefined,
    );
    return;
  }
  refreshIssueLists(environmentId);
}
