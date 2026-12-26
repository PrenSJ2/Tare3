import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { IssueTrackerKind, type ThreadIssueLink } from "@t3tools/contracts/issue";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { threadKey } from "./entities.ts";
import { presentThreadShell } from "./models.ts";
import {
  createNeedsYouAtoms,
  createNeedsYouDecisions,
  needsYouPromptText,
  needsYouQuickReply,
  needsYouQuickReplyAnswers,
  selectNeedsYouThreads,
} from "./needsYou.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import type { PendingThreadRequests, ThreadPendingUserInput } from "./threadRequests.ts";

const environmentId = EnvironmentId.make("environment-1");

const issue: ThreadIssueLink = {
  tracker: IssueTrackerKind.make("github"),
  host: "github.com",
  scope: "owner/repo",
  key: "2",
  projectId: ProjectId.make("project-1"),
  url: "https://github.com/owner/repo/issues/2",
  source: "manual",
  linkedAt: "2026-12-01T00:00:00.000Z",
  displayKey: "#2",
  title: "Watch app on visi",
};

function waiting(
  id: string,
  request: { kind: "command" | "user_input"; at: string; blocking?: boolean } | null,
  overrides: Partial<typeof v2ThreadShell> = {},
) {
  return presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: ThreadId.make(id),
    title: id,
    pendingRuntimeRequest:
      request === null
        ? null
        : {
            id: RuntimeRequestId.make(`${id}-request`),
            kind: request.kind,
            createdAt: DateTime.makeUnsafe(request.at),
            ...(request.blocking === undefined ? {} : { blocking: request.blocking }),
          },
    ...overrides,
  });
}

describe("selectNeedsYouThreads", () => {
  it("puts blocked tool calls first, then questions the run waits on, oldest first", () => {
    const parent = waiting("parent", null, { issues: [issue] });
    const threads = [
      waiting("async-question", {
        kind: "user_input",
        at: "2026-12-01T00:00:00Z",
        blocking: false,
      }),
      waiting("new-question", { kind: "user_input", at: "2026-12-03T00:00:00Z" }),
      waiting("old-question", { kind: "user_input", at: "2026-12-02T00:00:00Z" }),
      waiting(
        "subagent-approval",
        { kind: "command", at: "2026-12-04T00:00:00Z" },
        {
          lineage: {
            rootThreadId: parent.id,
            parentThreadId: parent.id,
            relationshipToParent: "subagent",
          },
        },
      ),
      waiting(
        "archived",
        { kind: "command", at: "2026-11-01T00:00:00Z" },
        {
          archivedAt: DateTime.makeUnsafe("2026-12-05T00:00:00Z"),
        },
      ),
      parent,
    ];
    const selected = selectNeedsYouThreads(threads);
    expect(selected.map((entry) => entry.thread.title)).toEqual([
      "subagent-approval",
      "old-question",
      "new-question",
      "async-question",
    ]);
    // A subagent's request names the ticket its parent works on.
    expect(selected[0]!.issue).toBe(issue);
  });
});

it("counts from thread shells alone and loads details only for waiting threads", () => {
  const quiet = waiting("quiet", null);
  const asking = waiting("asking", { kind: "user_input", at: "2026-12-01T00:00:00Z" });
  const shells = Atom.make([quiet, asking]);
  const request: ThreadPendingUserInput = {
    requestId: RuntimeRequestId.make("asking-request"),
    createdAt: "2026-12-01T00:00:00Z",
    questions: [],
    responseCapability: "live",
    dismissible: false,
  };
  const details = Atom.family((_key: string) =>
    Atom.make<PendingThreadRequests | null>({ approvals: [], userInputs: [request] }),
  );
  const readDetails = vi.fn((ref: ScopedThreadRef) => details(threadKey(ref)));
  const decisions = createNeedsYouDecisions();
  const needsYou = createNeedsYouAtoms({
    threadShellsAtom: shells,
    pendingRequestsAtom: readDetails,
    projectAtom: () => Atom.make({ title: "tare" }),
    decisionsAtom: decisions.decisionsAtom,
  });
  const registry = AtomRegistry.make();
  const unmountCount = registry.mount(needsYou.countAtom);
  expect(registry.get(needsYou.countAtom)).toBe(1);
  expect(readDetails).not.toHaveBeenCalled();

  const unregister = decisions.register(registry, {
    id: "library",
    decisionsAtom: Atom.make([
      {
        key: "memory-1",
        kind: "memory" as const,
        where: "tare",
        text: "Use uv for Python",
        raisedAt: "2026-12-01T00:00:00Z",
        actions: [],
      },
    ]),
  });
  expect(registry.get(needsYou.countAtom)).toBe(2);
  unregister();
  expect(registry.get(needsYou.countAtom)).toBe(1);

  const unmountEntries = registry.mount(needsYou.entriesAtom);
  const entries = registry.get(needsYou.entriesAtom);
  expect(entries).toMatchObject([{ kind: "question", request, projectTitle: "tare" }]);
  expect(readDetails.mock.calls.map(([ref]) => ref.threadId)).toEqual([asking.id]);
  unmountEntries();
  unmountCount();
  registry.dispose();
});

it("answers a single question from a pick or a typed line", () => {
  const request: ThreadPendingUserInput = {
    requestId: RuntimeRequestId.make("clips"),
    createdAt: "2026-12-01T00:00:00Z",
    questions: [
      {
        id: "clips",
        header: "Clips",
        question: "Which three clips go in the reel?",
        options: [{ label: "The first three", description: "Opening clips", value: "first" }],
        multiSelect: false,
      },
    ],
    responseCapability: "live",
    dismissible: false,
  };
  expect(needsYouQuickReply(request)).toMatchObject({
    options: [{ label: "The first three", value: "first" }],
    acceptsText: true,
  });
  expect(needsYouQuickReplyAnswers(request, { option: "first" })).toEqual({ clips: "first" });
  expect(needsYouQuickReplyAnswers(request, { text: "  2, 5 and 7 " })).toEqual({
    clips: "2, 5 and 7",
  });
  expect(needsYouQuickReplyAnswers(request, { text: "   " })).toBeNull();
  const prefilled = {
    ...request,
    questions: [{ ...request.questions[0]!, initialAnswer: "The first three" }],
  };
  expect(needsYouQuickReplyAnswers(prefilled, { text: "   " })).toBeNull();
  expect(
    needsYouQuickReply({ ...request, questions: [request.questions[0]!, request.questions[0]!] }),
  ).toBeNull();
});

it("runs an optional prompt on a blank line and holds a required one until something is typed", () => {
  const prompt = { label: "Why not?", placeholder: "Why not?" };
  expect(needsYouPromptText({ ...prompt, optional: true }, "  ")).toBe("");
  expect(needsYouPromptText({ ...prompt, optional: false }, "  ")).toBeNull();
  expect(needsYouPromptText({ ...prompt, optional: false }, " stale ")).toBe("stale");
});
