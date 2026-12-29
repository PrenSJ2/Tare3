import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { IssueTrackerKind, type ThreadIssueLink } from "@t3tools/contracts/issue";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  EMPTY_WATCH_REPLY_LEDGER,
  WATCH_MAX_HANDLED,
  WATCH_MAX_ITEMS,
  WATCH_MAX_TEXT,
  createWatchReplyRunner,
  decodeWatchReply,
  encodeWatchSnapshot,
  resolveWatchReply,
  serializeWatchSnapshot,
  type WatchSnapshotLabels,
} from "./watchNeedsYou.ts";
import type { NeedsYouDecision, NeedsYouEntry } from "./needsYou.ts";
import type { ThreadPendingApproval, ThreadPendingUserInput } from "./threadRequests.ts";

const environmentId = EnvironmentId.make("environment-1");
const now = "2026-12-21T10:00:00.000Z";

const labels: WatchSnapshotLabels = {
  allowOnce: "Allow once",
  decline: "Decline",
  reply: "Reply",
  waiting: "Waiting on you",
  askingSomething: "The agent is asking you something.",
  agentStopped: "The agent stopped",
  openOnPhone: "Open it on your phone",
  cannotRespond: "This phone cannot answer here",
  pushHooksQuestion: "Run the push hooks?",
  decisionKind: () => "Memory",
};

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
  title: "Watch app",
};

const base = (id: string) => ({
  key: `${environmentId}:${id}`,
  thread: { environmentId, threadId: ThreadId.make(id) },
  threadTitle: `Thread ${id}`,
  projectTitle: "tare",
  issue: null,
  urgency: 1 as const,
  waitingSince: "2026-12-21T09:00:00.000Z",
});

const approval: ThreadPendingApproval = {
  requestId: RuntimeRequestId.make("approval-1"),
  requestKind: "command",
  createdAt: "2026-12-21T09:00:00.000Z",
  detail: "rm -rf build​",
  responseCapability: "live",
};

const question: ThreadPendingUserInput = {
  requestId: RuntimeRequestId.make("question-1"),
  createdAt: "2026-12-21T09:00:00.000Z",
  questions: [
    {
      id: "clips",
      header: "Clips",
      question: "Which clips go in the reel?",
      options: [
        { label: "The first three", description: "Opening clips", value: "first" },
        { label: "The last three", description: "Closing clips" },
      ],
      multiSelect: false,
    },
  ],
  responseCapability: "live",
  dismissible: false,
};

const approvalEntry: NeedsYouEntry = {
  ...base("a"),
  key: `${environmentId}:a:approval-1`,
  urgency: 0,
  issue,
  kind: "approval",
  approval,
};
const questionEntry: NeedsYouEntry = {
  ...base("q"),
  key: `${environmentId}:q:question-1`,
  kind: "question",
  request: question,
};
const waitingEntry: NeedsYouEntry = { ...base("w"), projectTitle: null, kind: "waiting" };

const accept = vi.fn(async () => undefined);
const decision: NeedsYouDecision = {
  key: "tare-memory:due",
  kind: "memory",
  where: null,
  text: "2 saved memories are due for review",
  raisedAt: "2026-12-21T08:00:00.000Z",
  actions: [{ id: "review", label: "Review", primary: true, run: accept }],
};

const encode = (overrides: Partial<Parameters<typeof encodeWatchSnapshot>[0]> = {}) =>
  encodeWatchSnapshot({
    entries: [approvalEntry, questionEntry, waitingEntry],
    decisions: [decision],
    labels,
    canRespond: () => true,
    ...overrides,
  });

describe("encodeWatchSnapshot", () => {
  it("lists every row with its project, title, text and the phone's own actions", () => {
    const snapshot = encode();
    expect(snapshot).toMatchObject({ v: 1, count: 4 });
    expect(snapshot.items).toEqual([
      {
        id: approvalEntry.key,
        kind: "approval",
        project: "tare",
        title: "#2 Watch app",
        // Characters a screen would not draw are named, as on the phone.
        text: expect.stringContaining("rm -rf build"),
        since: "2026-12-21T09:00:00.000Z",
        urgent: true,
        actions: [
          { id: "approve:accept", label: "Allow once", tone: "primary" },
          { id: "approve:decline", label: "Decline", tone: "secondary" },
        ],
        note: null,
      },
      {
        id: questionEntry.key,
        kind: "question",
        project: "tare",
        title: "Thread q",
        text: "Which clips go in the reel?",
        since: "2026-12-21T09:00:00.000Z",
        urgent: false,
        actions: [
          { id: "option:0", label: "The first three", tone: "secondary" },
          { id: "option:1", label: "The last three", tone: "secondary" },
          { id: "text", label: "Reply", tone: "primary" },
        ],
        note: null,
      },
      {
        id: waitingEntry.key,
        kind: "waiting",
        project: null,
        title: "Thread w",
        text: "Waiting on you",
        since: "2026-12-21T09:00:00.000Z",
        urgent: false,
        actions: [],
        note: null,
      },
      {
        id: "tare-memory:due",
        kind: "decision",
        project: null,
        title: "Memory",
        text: "2 saved memories are due for review",
        since: "2026-12-21T08:00:00.000Z",
        urgent: false,
        actions: [{ id: "decide:review", label: "Review", tone: "primary" }],
        note: null,
      },
    ]);
  });

  it("serializes to the JSON the watch decodes, stamped with the send time", () => {
    const snapshot = encode();
    expect(JSON.parse(serializeWatchSnapshot(snapshot, now))).toEqual({
      ...snapshot,
      sentAt: "2026-12-21T10:00:00.000Z",
    });
  });

  it("offers no answers the phone could not send, and says why", () => {
    const stopped = {
      ...approvalEntry,
      approval: { ...approval, responseCapability: "not_resumable" as const },
    };
    const [stoppedItem, questionItem] = encode({
      entries: [stopped, questionEntry],
      decisions: [],
      canRespond: (entry) => entry.kind !== "question",
    }).items;
    expect(stoppedItem).toMatchObject({ actions: [], note: "The agent stopped" });
    expect(questionItem).toMatchObject({ actions: [], note: "This phone cannot answer here" });
  });

  it("keeps the provider's own approval choices and the push hooks question", () => {
    const item = encode({
      entries: [
        {
          ...approvalEntry,
          approval: {
            ...approval,
            pushHooks: { branch: "main", files: [".husky/pre-push"], commands: [] },
            options: [
              { decision: "acceptForSession", label: "Allow for this session" },
              { decision: "accept", label: "Yes" },
              { decision: "decline", label: "No" },
            ],
          },
        },
      ],
      decisions: [],
    }).items[0];
    expect(item?.text).toBe("Run the push hooks?");
    expect(item?.actions.map((action) => action.id)).toEqual(["approve:accept", "approve:decline"]);
  });

  it("sends a question with many picks as a typed reply only", () => {
    const many = {
      ...questionEntry,
      request: {
        ...question,
        questions: [
          {
            ...question.questions[0]!,
            options: ["a", "b", "c", "d", "e"].map((label) => ({ label, description: label })),
          },
        ],
      },
    };
    expect(encode({ entries: [many], decisions: [] }).items[0]?.actions).toEqual([
      { id: "text", label: "Reply", tone: "primary" },
    ]);
  });

  it("cuts long text and long lists but counts everything", () => {
    const long = Array.from({ length: WATCH_MAX_ITEMS + 5 }, (_, index) => ({
      ...waitingEntry,
      key: `w${index}`,
      threadTitle: "x".repeat(500),
    }));
    const snapshot = encode({ entries: long, decisions: [] });
    expect(snapshot.count).toBe(WATCH_MAX_ITEMS + 5);
    expect(snapshot.items).toHaveLength(WATCH_MAX_ITEMS);
    expect(snapshot.items[0]!.title.length).toBeLessThanOrEqual(120);
    expect(snapshot.items[0]!.title.endsWith("…")).toBe(true);
    const longText = encode({
      entries: [{ ...approvalEntry, approval: { ...approval, detail: "y ".repeat(800) } }],
      decisions: [],
    });
    expect(longText.items[0]!.text.length).toBeLessThanOrEqual(WATCH_MAX_TEXT);
  });

  it("shows the last failed answer from the watch on its row", () => {
    const failures = new Map([[questionEntry.key, "That answer did not reach the conversation."]]);
    expect(encode({ failures }).items[1]?.note).toBe("That answer did not reach the conversation.");
  });

  it("is empty when nothing waits", () => {
    expect(encode({ entries: [], decisions: [] })).toEqual({
      v: 1,
      count: 0,
      items: [],
      handled: [],
    });
  });

  it("names the watch's latest replies the phone is done with", () => {
    const ids = Array.from({ length: WATCH_MAX_HANDLED + 3 }, (_, index) => `reply-${index}`);
    expect(encode({ handled: ids }).handled).toEqual(ids.slice(3));
  });
});

describe("decodeWatchReply", () => {
  it("reads a reply and rejects anything else", () => {
    expect(decodeWatchReply('{"v":1,"itemId":"a","actionId":"approve:accept"}')).toEqual({
      itemId: "a",
      actionId: "approve:accept",
    });
    expect(decodeWatchReply('{"v":1,"itemId":"a","actionId":"text","text":"yes"}')).toEqual({
      itemId: "a",
      actionId: "text",
      text: "yes",
    });
    expect(decodeWatchReply('{"v":1,"replyId":"r1","itemId":"a","actionId":"option:0"}')).toEqual({
      replyId: "r1",
      itemId: "a",
      actionId: "option:0",
    });
    expect(decodeWatchReply('{"v":1,"replyId":7,"itemId":"a","actionId":"x"}')).toBeNull();
    expect(decodeWatchReply("not json")).toBeNull();
    expect(decodeWatchReply("null")).toBeNull();
    expect(decodeWatchReply('{"v":2,"itemId":"a","actionId":"x"}')).toBeNull();
    expect(decodeWatchReply('{"v":1,"itemId":3,"actionId":"x"}')).toBeNull();
    expect(decodeWatchReply('{"v":1,"itemId":"a","actionId":"text","text":4}')).toBeNull();
  });
});

describe("resolveWatchReply", () => {
  const state = {
    entries: [approvalEntry, questionEntry, waitingEntry],
    decisions: [decision],
    canRespond: () => true,
  };

  it("turns an approval into the decision the phone's button sends", () => {
    expect(
      resolveWatchReply({ itemId: approvalEntry.key, actionId: "approve:decline" }, state),
    ).toEqual({ kind: "approval", entry: approvalEntry, decision: "decline" });
    expect(
      resolveWatchReply({ itemId: approvalEntry.key, actionId: "approve:cancel" }, state),
    ).toBeNull();
  });

  it("turns a pick or a typed line into the question's answers", () => {
    expect(resolveWatchReply({ itemId: questionEntry.key, actionId: "option:0" }, state)).toEqual({
      kind: "answer",
      entry: questionEntry,
      answers: { clips: "first" },
    });
    expect(resolveWatchReply({ itemId: questionEntry.key, actionId: "option:1" }, state)).toEqual({
      kind: "answer",
      entry: questionEntry,
      answers: { clips: "The last three" },
    });
    expect(
      resolveWatchReply({ itemId: questionEntry.key, actionId: "text", text: " 2 and 5 " }, state),
    ).toEqual({ kind: "answer", entry: questionEntry, answers: { clips: "2 and 5" } });
    expect(
      resolveWatchReply({ itemId: questionEntry.key, actionId: "text", text: "  " }, state),
    ).toBeNull();
    expect(
      resolveWatchReply({ itemId: questionEntry.key, actionId: "option:9" }, state),
    ).toBeNull();
    // Not a pick's index: Number("") would be the first pick.
    expect(resolveWatchReply({ itemId: questionEntry.key, actionId: "option:" }, state)).toBeNull();
    expect(
      resolveWatchReply({ itemId: questionEntry.key, actionId: "option:0.0" }, state),
    ).toBeNull();
  });

  it("runs a decision's own action", () => {
    expect(resolveWatchReply({ itemId: decision.key, actionId: "decide:review" }, state)).toEqual({
      kind: "decision",
      action: decision.actions[0],
    });
    expect(resolveWatchReply({ itemId: decision.key, actionId: "decide:other" }, state)).toBeNull();
  });

  it("ignores rows answered elsewhere, waiting rows and stopped approvals", () => {
    expect(resolveWatchReply({ itemId: "gone", actionId: "approve:accept" }, state)).toBeNull();
    expect(
      resolveWatchReply({ itemId: waitingEntry.key, actionId: "text", text: "hi" }, state),
    ).toBeNull();
    const stopped = {
      ...approvalEntry,
      approval: { ...approval, responseCapability: "not_resumable" as const },
    };
    expect(
      resolveWatchReply(
        { itemId: stopped.key, actionId: "approve:accept" },
        { entries: [stopped], decisions: [], canRespond: () => true },
      ),
    ).toBeNull();
  });

  it("answers nothing where this phone may not answer, as its own buttons do", () => {
    const denied = { ...state, canRespond: () => false };
    expect(
      resolveWatchReply({ itemId: approvalEntry.key, actionId: "approve:accept" }, denied),
    ).toBeNull();
    expect(
      resolveWatchReply({ itemId: questionEntry.key, actionId: "option:0" }, denied),
    ).toBeNull();
  });
});

describe("createWatchReplyRunner", () => {
  it("runs a reply once, keeps an answered row as sent, and reports a failed one", async () => {
    let ledger = EMPTY_WATCH_REPLY_LEDGER;
    const failedHandled = Promise.withResolvers<void>();
    const respondToApproval = vi.fn(async () => AsyncResult.success<void, never>(undefined));
    const respondToUserInput = vi.fn(async () =>
      AsyncResult.failure<void, Error>(Cause.fail(new Error("offline"))),
    );
    const run = createWatchReplyRunner({
      read: () => ({
        entries: [approvalEntry, questionEntry],
        decisions: [],
        canRespond: () => true,
      }),
      respondToApproval,
      respondToUserInput,
      answerFailed: "That answer did not reach the conversation.",
      decisionFailed: "That did not go through.",
      update: (change) => {
        ledger = change(ledger);
        if (ledger.handled.includes("r2")) failedHandled.resolve();
      },
    });
    const reply = (replyId: string, itemId: string, actionId: string) =>
      JSON.stringify({ v: 1, replyId, itemId, actionId });

    run(reply("r1", approvalEntry.key, "approve:accept"));
    run(reply("r1", approvalEntry.key, "approve:accept"));
    run(reply("r2", questionEntry.key, "option:0"));
    run(reply("r3", "gone", "approve:accept"));
    await failedHandled.promise;

    expect(respondToApproval).toHaveBeenCalledTimes(1);
    expect(respondToApproval).toHaveBeenCalledWith(approvalEntry, "accept");
    // r1 succeeded, so its row stays sent until it drops out; r2 failed and r3 had nothing to run.
    expect(ledger.handled).toEqual(["r3", "r2"]);
    expect(ledger.failures.get(questionEntry.key)).toBe("offline");
  });
});
