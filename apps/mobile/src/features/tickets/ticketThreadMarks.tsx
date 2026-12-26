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
  withDraftThreadMark,
  type DraftThreadMark,
  type TicketRef,
} from "@t3tools/client-runtime/state/tickets";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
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
