import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  bindDraftThreadMark,
  withDraftThreadMark,
  type DraftThreadMark,
} from "@t3tools/client-runtime/state/tickets";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useEffectEvent } from "react";

import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShellSelector } from "../../state/entities";
import { refreshIssueLists } from "../../state/issues";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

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

/** Tags and links each ticket or orchestrator draft once its first send has created its thread. */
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
  const setTag = useAtomCommand(threadEnvironment.setTag);
  const linkIssue = useAtomCommand(threadEnvironment.linkIssue);
  const apply = async () => {
    const { environmentId } = mark;
    const results = await Promise.all([
      mark.tag === undefined
        ? null
        : setTag({ environmentId, input: { threadId, tag: mark.tag, tagged: true } }),
      mark.issue === undefined
        ? null
        : linkIssue({ environmentId, input: { threadId, ...mark.issue, source: "manual" } }),
    ]);
    // A failure is reported by the command; the mark stays so the next launch tries again.
    if (results.some((result) => result !== null && AsyncResult.isFailure(result))) return;
    await removeTicketThreadMark(mark);
    if (mark.issue !== undefined) refreshIssueLists(environmentId);
  };
  const onThreadCreated = useEffectEvent(() => void apply());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server thread appears on its own after the draft's first send; the marks follow it
  useEffect(() => {
    if (exists) onThreadCreated();
  }, [exists]);
  return null;
}
