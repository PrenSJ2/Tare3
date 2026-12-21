import { PendingThreadMark, withPendingThreadMark } from "@t3tools/client-runtime/state/tickets";
import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";

const PENDING_THREAD_MARKS_KEY = "tare3:pending-thread-marks:v1";
const PendingThreadMarks = Schema.Array(PendingThreadMark);
const NO_MARKS: ReadonlyArray<PendingThreadMark> = [];

export function readPendingThreadMarks(): ReadonlyArray<PendingThreadMark> {
  return readLocalStorageValue(PENDING_THREAD_MARKS_KEY, NO_MARKS, PendingThreadMarks);
}

export function addPendingThreadMark(mark: PendingThreadMark) {
  writeLocalStorageValue(
    PENDING_THREAD_MARKS_KEY,
    (marks) => withPendingThreadMark(marks, mark, Date.now()),
    NO_MARKS,
    PendingThreadMarks,
  );
}

export function removePendingThreadMark(
  mark: Pick<PendingThreadMark, "environmentId" | "threadId">,
) {
  writeLocalStorageValue(
    PENDING_THREAD_MARKS_KEY,
    (marks) =>
      marks.filter(
        (existing) =>
          !(existing.environmentId === mark.environmentId && existing.threadId === mark.threadId),
      ),
    NO_MARKS,
    PendingThreadMarks,
  );
}

export function usePendingThreadMarks(): ReadonlyArray<PendingThreadMark> {
  return useLocalStorage(PENDING_THREAD_MARKS_KEY, NO_MARKS, PendingThreadMarks)[0];
}
