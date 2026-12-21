import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { PendingThreadMark } from "@t3tools/client-runtime/state/tickets";
import { useEffect, useEffectEvent } from "react";

import { useQuietThreadShellSelector } from "~/state/entities";
import { refreshIssueLists } from "~/state/issues";
import { removePendingThreadMark, usePendingThreadMarks } from "~/state/pendingThreadMarks";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

/** Tags and links each ticket or orchestrator draft once its first send has created its thread. */
export function PendingThreadMarks() {
  const marks = usePendingThreadMarks();
  return marks.map((mark) => (
    <PendingThreadMarkWatcher key={`${mark.environmentId}:${mark.threadId}`} mark={mark} />
  ));
}

function PendingThreadMarkWatcher({ mark }: { mark: PendingThreadMark }) {
  const exists = useQuietThreadShellSelector(
    scopeThreadRef(mark.environmentId, mark.threadId),
    (shell) => shell !== null,
  );
  const setTag = useAtomCommand(threadEnvironment.setTag);
  const linkIssue = useAtomCommand(threadEnvironment.linkIssue);
  const apply = async () => {
    const { environmentId, threadId } = mark;
    const results = await Promise.all([
      mark.tag === undefined
        ? null
        : setTag({ environmentId, input: { threadId, tag: mark.tag, tagged: true } }),
      mark.issue === undefined
        ? null
        : linkIssue({ environmentId, input: { threadId, ...mark.issue, source: "manual" } }),
    ]);
    // A failure is reported by the command; the mark stays so the next load tries again.
    if (results.some((result) => result?._tag === "Failure")) return;
    removePendingThreadMark(mark);
    if (mark.issue !== undefined) refreshIssueLists(environmentId);
  };
  const onThreadCreated = useEffectEvent(() => void apply());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server thread appears on its own after the draft's first send; the marks follow it
  useEffect(() => {
    if (exists) onThreadCreated();
  }, [exists]);
  return null;
}
