import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  applyThreadMark,
  bindDraftThreadMark,
  waitingTicketDrafts,
  withDraftThreadMark,
  type DraftThreadMark,
  type TicketRef,
} from "@t3tools/client-runtime/state/tickets";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";

import * as Dialog from "../../components/ui/Dialog";
import type { MessageResolver } from "../../i18n/messages";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShellSelector } from "../../state/entities";
import { issueEnvironment, refreshIssueLists } from "../../state/issues";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { threadEnvironment } from "../../state/threads";
import {
  clearComposerDraft,
  composerDraftsAtom,
  ensureComposerDraftsLoaded,
} from "../../state/use-composer-drafts";

const NO_MARKS: ReadonlyArray<DraftThreadMark> = [];

function marksOf(preferences: AsyncResult.AsyncResult<Preferences, unknown>) {
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.ticketThreadMarks ?? NO_MARKS)
    : NO_MARKS;
}

export function readTicketThreadMarks(): ReadonlyArray<DraftThreadMark> {
  return marksOf(appAtomRegistry.get(mobilePreferencesAtom));
}

function updateTicketThreadMarks(
  transform: (marks: ReadonlyArray<DraftThreadMark>) => ReadonlyArray<DraftThreadMark>,
) {
  return runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    {
      transform: (current) => ({
        ticketThreadMarks: transform(current.ticketThreadMarks ?? NO_MARKS),
      }),
    },
    { reportFailure: false },
  );
}

/** Marks a draft as a ticket's conversation or the project's orchestrator, before it is sent. */
export function addTicketThreadMark(mark: DraftThreadMark) {
  return updateTicketThreadMarks((marks) => withDraftThreadMark(marks, mark, Date.now()));
}

/** Called once a draft's first send has named its thread; drafts nobody marked write nothing. */
export function bindTicketThreadMark(
  draftId: string,
  thread: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
  },
) {
  if (!readTicketThreadMarks().some((mark) => mark.draftId === draftId)) return;
  void updateTicketThreadMarks((marks) => bindDraftThreadMark(marks, draftId, thread));
}

/** An unsent draft started on a ticket, still in the project it was started in. */
export type TicketDraft = DraftThreadMark & {
  readonly issue: NonNullable<DraftThreadMark["issue"]>;
};

const NO_TICKET_DRAFTS: ReadonlyArray<TicketDraft> = [];

// Compared by mark, so typing in a draft does not redraw the screens that list it. A draft
// emptied by hand or discarded from the thread list keeps its project, so one with nothing in it
// is not waiting.
const ticketDraftsAtom = Atom.make((get): ReadonlyArray<TicketDraft> => {
  const drafts = get(composerDraftsAtom);
  const waiting = waitingTicketDrafts(marksOf(get(mobilePreferencesAtom)), (mark) => {
    const draft = mark.threadId === undefined ? drafts[mark.draftId] : undefined;
    return draft !== undefined && (draft.text.trim().length > 0 || draft.attachments.length > 0)
      ? draft.project
      : null;
  });
  return waiting.length === 0 ? NO_TICKET_DRAFTS : waiting;
}).pipe(
  Atom.withEquality(
    (a: ReadonlyArray<TicketDraft>, b: ReadonlyArray<TicketDraft>) =>
      a.length === b.length && a.every((mark, index) => mark === b[index]),
  ),
  Atom.withLabel("mobile:ticket-drafts"),
);

/** Read once the composer drafts have loaded; before that it finds none. */
export function readTicketDrafts(): ReadonlyArray<TicketDraft> {
  return appAtomRegistry.get(ticketDraftsAtom);
}

/** The drafts started on tickets that are still drafts, each listed under its ticket. */
export function useTicketDrafts(): ReadonlyArray<TicketDraft> {
  const drafts = useAtomValue(ticketDraftsAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts loading persisted composer drafts from native storage on first use
  useEffect(() => {
    ensureComposerDraftsLoaded();
  }, []);
  return drafts;
}

/** Drops a ticket's unsent draft and its tie to the ticket. */
export function discardTicketDraft(draft: TicketDraft) {
  clearComposerDraft(draft.draftId);
  return removeTicketThreadMark(draft);
}

function removeTicketThreadMark(mark: DraftThreadMark) {
  return updateTicketThreadMarks((marks) =>
    marks.filter(
      (existing) =>
        !(existing.environmentId === mark.environmentId && existing.draftId === mark.draftId),
    ),
  );
}

/**
 * Tags and links each ticket or orchestrator draft once its first send has created its thread,
 * and starts the ticket then.
 */
export function TicketThreadMarks() {
  const marks = useAtomValue(mobilePreferencesAtom, marksOf);
  return marks.flatMap((mark) =>
    mark.threadId === undefined
      ? []
      : [
          <TicketThreadMarkWatcher
            key={`${mark.environmentId}:${mark.draftId}`}
            mark={mark}
            threadId={mark.threadId}
          />,
        ],
  );
}

function TicketThreadMarkWatcher(props: {
  readonly mark: DraftThreadMark;
  readonly threadId: ThreadId;
}) {
  const { mark, threadId } = props;
  const exists = useQuietThreadShellSelector(
    scopeThreadRef(mark.environmentId, threadId),
    (shell) => shell !== null,
  );
  const messages = useMessages();
  const apply = async () => {
    // The mark stays when its tag or link did not take, so the next launch tries again. The
    // ticket moves to In progress here, on the first send, not when its draft was opened.
    if (await finishTicketThreadMark(mark, threadId, messages)) await removeTicketThreadMark(mark);
  };
  const onThreadCreated = useEffectEvent(() => void apply());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server thread appears on its own after the draft's first send; the marks follow it
  useEffect(() => {
    if (exists) onThreadCreated();
  }, [exists]);
  return null;
}

/**
 * Once a marked draft's first send has created its thread: tags it or links it to its ticket,
 * and moves the ticket to In progress now that a message has been sent on it. Returns false when
 * the tag or link did not take, so the mark stays and is tried again.
 */
export async function finishTicketThreadMark(
  mark: DraftThreadMark,
  threadId: ThreadId,
  messages: MessageResolver,
): Promise<boolean> {
  const { environmentId } = mark;
  let moveFailure: unknown = null;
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
    moveTicket: async (issue, state) => {
      const moved = await runAtomCommand(
        appAtomRegistry,
        issueEnvironment.setState,
        { environmentId, input: { ...ticketReference(issue), state } },
        { reportFailure: false },
      );
      if (moved._tag !== "Failure") return true;
      moveFailure = squashAtomCommandFailure(moved);
      return false;
    },
  });
  if (!outcome.applied) return false;
  if (outcome.startedAs !== null && !outcome.moved) {
    Dialog.alert(
      messages(msg`Could not move the ticket to ${{ state: outcome.startedAs }}`),
      moveFailure instanceof Error ? moveFailure.message : undefined,
    );
  }
  if (mark.issue !== undefined) refreshIssueLists(environmentId);
  return true;
}

function ticketReference(ticket: Omit<TicketRef, "url" | "displayKey" | "title">) {
  const { projectId, tracker, host, scope, key } = ticket;
  return { projectId, tracker, host, scope, key };
}
