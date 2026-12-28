import { useAtomValue } from "@effect/atom-react";
import type { DraftThreadMark } from "@t3tools/client-runtime/state/tickets";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useEffect } from "react";

import { preferencesAtom } from "../../state/preferences.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import { finishTicketThreadMark } from "../../state/tickets.ts";
import { removeTicketThreadMark } from "../../state/ticketThreadMarks.ts";

/**
 * Tags and links each ticket or orchestrator draft once its first send has created its thread,
 * and starts the ticket then.
 */
export function TicketThreadMarks() {
  const marks = useAtomValue(preferencesAtom, (preferences) => preferences.ticketThreadMarks);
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
  const exists = useAtomValue(
    environmentThreadShells.threadShellAtom({ environmentId: mark.environmentId, threadId }),
    (shell) => shell !== null,
  );
  // The server thread appears on its own after the draft's first send, and the marks follow it.
  // The mark stays when its tag or link did not take, so the next launch tries again.
  useEffect(() => {
    if (!exists) return;
    void finishTicketThreadMark(mark, threadId).then((finished) =>
      finished ? removeTicketThreadMark(mark) : undefined,
    );
  }, [exists, mark, threadId]);
  return null;
}
