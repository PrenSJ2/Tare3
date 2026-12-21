import type { PendingThreadMark } from "@t3tools/client-runtime/state/tickets";
import { useShallow } from "zustand/react/shallow";

import { useComposerDraftStore, type DraftId } from "~/composerDraftStore";
import { usePendingThreadMarks } from "~/state/pendingThreadMarks";

/** An unsent draft started on a ticket, still in the project it was started in. */
export type TicketDraft = PendingThreadMark & {
  readonly draftId: DraftId;
  readonly issue: NonNullable<PendingThreadMark["issue"]>;
};

const NO_DRAFT_IDS: ReadonlyArray<string> = [];

/**
 * The drafts started on tickets that are still drafts: the sidebar lists each under its ticket
 * from the moment it is opened, before its first send links the thread on the server.
 */
export function useTicketDrafts(): ReadonlyArray<TicketDraft> {
  const marks = usePendingThreadMarks();
  const live = useComposerDraftStore(
    useShallow((store) => {
      const ids = marks.flatMap((mark) => {
        const session = store.draftThreadsByThreadKey[mark.draftId];
        return mark.issue !== undefined &&
          session !== undefined &&
          session.promotedTo == null &&
          session.environmentId === mark.environmentId &&
          session.projectId === mark.projectId
          ? [mark.draftId]
          : [];
      });
      return ids.length === 0 ? NO_DRAFT_IDS : ids;
    }),
  );
  return marks.filter((mark): mark is TicketDraft => live.includes(mark.draftId));
}
