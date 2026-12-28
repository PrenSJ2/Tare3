/**
 * Finishing a ticket or orchestrator mark with a client's own command atoms. Apart from
 * `tickets.ts`, which stays free of the command runtime for the code that only groups a board.
 */
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { IssueDetail, IssueRef } from "@t3tools/contracts/issue";
import type { ThreadTag } from "@t3tools/contracts/threadTags";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "./runtime.ts";
import {
  applyThreadMark,
  ticketReference,
  type PendingThreadMark,
  type ThreadMarkOutcome,
} from "./tickets.ts";

type MarkCommand<Input> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: Input },
  unknown,
  unknown
>;

/** The commands and query a client's own atoms supply for `finishThreadMark`. */
export interface ThreadMarkAtoms {
  readonly setTag: MarkCommand<{
    readonly threadId: ThreadId;
    readonly tag: ThreadTag;
    readonly tagged: boolean;
  }>;
  readonly linkIssue: MarkCommand<
    NonNullable<PendingThreadMark["issue"]> & {
      readonly threadId: ThreadId;
      readonly source: "manual";
    }
  >;
  readonly detail: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: IssueRef;
  }) => Atom.Atom<AsyncResult.AsyncResult<IssueDetail, unknown>>;
  readonly setState: MarkCommand<IssueRef & { readonly state: string }>;
}

/** `moveFailure` is why the tracker refused the ticket's move, when it did; null otherwise. */
export type FinishedThreadMark = ThreadMarkOutcome & { readonly moveFailure: unknown };

/**
 * Once a marked draft's first send has created its thread: tags it or links it to its ticket, and
 * moves the ticket to In progress now that a message has been sent on it. `applied` is false when
 * the tag or link did not take, so the client keeps the mark and tries again.
 */
export async function finishThreadMark(
  registry: AtomRegistry.AtomRegistry,
  atoms: ThreadMarkAtoms,
  mark: Pick<PendingThreadMark, "environmentId" | "threadId" | "tag" | "issue">,
): Promise<FinishedThreadMark> {
  const { environmentId, threadId } = mark;
  let moveFailure: unknown = null;
  const outcome = await applyThreadMark(mark, {
    setTag: async (tag) =>
      (
        await runAtomCommand(registry, atoms.setTag, {
          environmentId,
          input: { threadId, tag, tagged: true },
        })
      )._tag !== "Failure",
    linkIssue: async (issue) =>
      (
        await runAtomCommand(registry, atoms.linkIssue, {
          environmentId,
          input: { threadId, ...issue, source: "manual" },
        })
      )._tag !== "Failure",
    readTicket: async (issue) => {
      const result = await executeAtomQuery(
        registry,
        atoms.detail({ environmentId, input: ticketReference(issue) }),
        { reportFailure: false },
      );
      return result._tag === "Success"
        ? { state: result.value.state, states: result.value.states }
        : null;
    },
    moveTicket: async (issue, state) => {
      const moved = await runAtomCommand(
        registry,
        atoms.setState,
        { environmentId, input: { ...ticketReference(issue), state } },
        { reportFailure: false },
      );
      if (moved._tag !== "Failure") return true;
      moveFailure = squashAtomCommandFailure(moved);
      return false;
    },
  });
  return { ...outcome, moveFailure };
}
