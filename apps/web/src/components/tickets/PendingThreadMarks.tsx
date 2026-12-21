import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { PendingThreadMark } from "@t3tools/client-runtime/state/tickets";
import { useMessages } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { useQuietThreadShellSelector } from "~/state/entities";
import { removePendingThreadMark, usePendingThreadMarks } from "~/state/pendingThreadMarks";

import { finishThreadMark, slotMarkedDrafts } from "./ticketActions";

/**
 * Tags and links each ticket or orchestrator draft once its first send has created its thread,
 * and starts the ticket then: a ticket moves to In progress on the first message, not the draft.
 */
export function PendingThreadMarks() {
  const marks = usePendingThreadMarks();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drafts marked before draft slots existed still sit in the project's ordinary slot; each moves to its own once
  useEffect(() => {
    slotMarkedDrafts(marks);
  }, [marks]);
  return marks.map((mark) => (
    <PendingThreadMarkWatcher key={`${mark.environmentId}:${mark.threadId}`} mark={mark} />
  ));
}

function PendingThreadMarkWatcher({ mark }: { mark: PendingThreadMark }) {
  const messages = useMessages();
  const exists = useQuietThreadShellSelector(
    scopeThreadRef(mark.environmentId, mark.threadId),
    (shell) => shell !== null,
  );
  const apply = async () => {
    // A failure is reported by the command; the mark stays so the next load tries again.
    if (await finishThreadMark(mark, messages)) removePendingThreadMark(mark);
  };
  const onThreadCreated = useEffectEvent(() => void apply());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server thread appears on its own after the draft's first send; the marks follow it
  useEffect(() => {
    if (exists) onThreadCreated();
  }, [exists]);
  return null;
}
