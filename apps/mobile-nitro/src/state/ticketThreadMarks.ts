import {
  bindDraftThreadMark,
  withDraftThreadMark,
  type DraftThreadMark,
} from "@t3tools/client-runtime/state/tickets";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { readPreferences, savePreferences } from "./preferences.ts";

// Apart from tickets.ts so the send path can bind a mark without loading the ticket listing.
export function readTicketThreadMarks(): ReadonlyArray<DraftThreadMark> {
  return readPreferences().ticketThreadMarks;
}

function updateTicketThreadMarks(
  transform: (marks: ReadonlyArray<DraftThreadMark>) => ReadonlyArray<DraftThreadMark>,
) {
  return savePreferences({ ticketThreadMarks: transform(readTicketThreadMarks()) });
}

/** Marks a draft as a ticket's conversation or the project's orchestrator, before it is sent. */
export function addTicketThreadMark(mark: DraftThreadMark) {
  return updateTicketThreadMarks((marks) => withDraftThreadMark(marks, mark, Date.now()));
}

/** Called once a draft's first send has handed its thread off; drafts nobody marked write nothing. */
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

export function removeTicketThreadMark(mark: DraftThreadMark) {
  return updateTicketThreadMarks((marks) =>
    marks.filter(
      (existing) =>
        !(existing.environmentId === mark.environmentId && existing.draftId === mark.draftId),
    ),
  );
}
