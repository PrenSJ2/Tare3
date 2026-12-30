import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { TARE_ORCHESTRATOR_THREAD_TAG } from "@t3tools/contracts/tareLibrary";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { presentThreadShell } from "./models.ts";
import { v2Now, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import {
  WATCH_MAX_ITEMS,
  decodeWatchReply,
  encodeWatchSnapshot,
  resolveWatchReply,
  serializeWatchSnapshot,
  type WatchItem,
} from "./watchNeedsYou.ts";
import {
  WATCH_MAX_REPLY,
  decodeWatchTalk,
  encodeWatchTalk,
  selectWatchConversations,
  watchTalkProgress,
  type WatchTalkProgress,
} from "./watchTalk.ts";

const environmentId = EnvironmentId.make("environment-1");

const shell = (id: string, tags: ReadonlyArray<string> = [], title = `Thread ${id}`) =>
  presentThreadShell(environmentId, { ...v2ThreadShell, id: ThreadId.make(id), title, tags });

const conversations = (threads: ReadonlyArray<ReturnType<typeof shell>>, canSend = true) =>
  selectWatchConversations({
    threads,
    projectTitle: () => "tare",
    canSend: () => canSend,
    resolve: mSource,
  });

const request = (id: string, conversationId: string, actionId: string, text?: string) =>
  decodeWatchReply(
    JSON.stringify({ v: 1, replyId: id, itemId: conversationId, actionId, text: text ?? null }),
  )!;

type Projection = Pick<OrchestrationV2ThreadProjection, "messages" | "runs">;

const message = (id: string, runId: string | null, role: "user" | "assistant", text: string) =>
  ({
    id: MessageId.make(id),
    runId: runId === null ? null : RunId.make(runId),
    role,
    text,
  }) as Projection["messages"][number];

const run = (id: string, userMessageId: string, status: string, started = true) =>
  ({
    id: RunId.make(id),
    userMessageId: MessageId.make(userMessageId),
    status,
    startedAt: started ? v2Now : null,
  }) as Projection["runs"][number];

const encode = (
  progress: WatchTalkProgress,
  overrides: Partial<Parameters<typeof encodeWatchTalk>[0]> = {},
) =>
  encodeWatchTalk({
    request: { id: "turn-1", conversationId: "talk:c" },
    queuedText: null,
    error: null,
    progress,
    item: null,
    resolve: mSource,
    ...overrides,
  });

describe("selectWatchConversations", () => {
  it("lists recent conversations, then general ones, only where this phone may send", () => {
    const threads = [shell("general", [TARE_ORCHESTRATOR_THREAD_TAG]), shell("a")];
    expect(conversations(threads)).toMatchObject([
      { project: "tare", title: "Thread a", general: false },
      { project: "tare", title: "Orchestrator", general: true },
    ]);
    expect(conversations(threads, false)).toEqual([]);
  });

  it("fits what WatchConnectivity carries at its longest, in a three-byte script", () => {
    const long = "語".repeat(2_000);
    const entries = Array.from({ length: WATCH_MAX_ITEMS + 5 }, (_, index) => ({
      key: `${environmentId}:${index}`,
      thread: { environmentId, threadId: ThreadId.make(`${index}`) },
      threadTitle: long,
      projectTitle: "tare",
      issue: null,
      urgency: 1 as const,
      waitingSince: "2026-12-21T09:00:00.000Z",
      kind: "question" as const,
      request: {
        requestId: "question-1" as never,
        createdAt: "2026-12-21T09:00:00.000Z",
        questions: [
          {
            id: "q",
            header: "Q",
            question: long,
            options: Array.from({ length: 4 }, () => ({ label: long, description: long })),
            multiSelect: false,
          },
        ],
        responseCapability: "live" as const,
        dismissible: false,
      },
    }));
    const threads = Array.from({ length: 40 }, (_, index) => shell(`${index}`, [], long));
    const snapshot = encodeWatchSnapshot({
      entries,
      decisions: [],
      labels: { reply: "Reply" } as never,
      canRespond: () => true,
      conversations: conversations(threads),
    });
    const talk = encode({ state: "done", reply: long });
    const json = serializeWatchSnapshot({ ...snapshot, talk }, "2026-12-21T10:00:00.000Z");
    expect(new TextEncoder().encode(json).length).toBeLessThan(60_000);
  });
});

describe("decodeWatchTalk", () => {
  it("reads a spoken message and a question about one, and nothing else", () => {
    const [conversation] = conversations([shell("a")]);
    const thread = { environmentId, threadId: "a" };
    expect(decodeWatchTalk(request("t", conversation!.id, "talk", " run it "))).toEqual({
      id: "t",
      conversationId: conversation!.id,
      thread,
      kind: "talk",
      text: "run it",
    });
    expect(decodeWatchTalk(request("t", conversation!.id, "follow"))).toMatchObject({
      kind: "follow",
      thread,
    });
    expect(decodeWatchTalk(request("t", conversation!.id, "talk", "  "))).toBeNull();
    expect(decodeWatchTalk(request("t", conversation!.id, "approve:accept"))).toBeNull();
    expect(decodeWatchTalk(request("t", "talk:not-a-thread", "talk", "hi"))).toBeNull();
  });

  it("never lets speech answer an approval", () => {
    const thread = { environmentId, threadId: ThreadId.make("a") };
    const entry = {
      key: `${environmentId}\u0000a:approval-1`,
      thread,
      threadTitle: "Thread a",
      projectTitle: "tare",
      issue: null,
      urgency: 0 as const,
      waitingSince: "2026-12-21T09:00:00.000Z",
      kind: "approval" as const,
      approval: {
        requestId: "approval-1" as never,
        requestKind: "command" as const,
        createdAt: "2026-12-21T09:00:00.000Z",
        responseCapability: "live" as const,
      },
    };
    const state = { entries: [entry], decisions: [], canRespond: () => true };
    const [conversation] = conversations([shell("a")]);
    for (const [itemId, actionId] of [
      [entry.key, "talk"],
      [entry.key, "text"],
      [conversation!.id, "talk"],
      [conversation!.id, "approve:accept"],
    ] as const) {
      expect(resolveWatchReply(request("t", itemId, actionId, "yes, allow it"), state)).toBeNull();
    }
  });
});

describe("watchTalkProgress", () => {
  it("waits for the message's own turn and takes its last words", () => {
    const messages = [
      message("old", "run-0", "assistant", "Earlier answer"),
      message("turn-1", "run-1", "user", "How is it going?"),
      message("m1", "run-1", "assistant", "Looking."),
      message("m2", "run-1", "assistant", "All green."),
    ];
    const at = (status: string) =>
      watchTalkProgress(
        { messages, runs: [run("run-0", "x", "completed"), run("run-1", "turn-1", status)] },
        "turn-1",
      );
    expect(watchTalkProgress(null, "turn-1")).toEqual({ state: "working" });
    expect(watchTalkProgress({ messages: [], runs: [] }, "turn-1")).toEqual({ state: "working" });
    expect(at("queued")).toEqual({ state: "working" });
    expect(at("completed")).toEqual({ state: "done", reply: "All green." });
    expect(at("failed")).toEqual({ state: "failed" });
    expect(at("interrupted")).toEqual({ state: "stopped" });
  });

  it("follows a message that steered a running turn into that turn", () => {
    const messages = [
      message("turn-1", "run-1", "user", "Also check the docs"),
      message("m1", "run-1", "assistant", "Docs are fine too."),
    ];
    const joined = run("run-1", "first", "completed");
    // Steered at once: no run of its own. Steered once ready: its queued run is cancelled.
    for (const runs of [[joined], [joined, run("run-2", "turn-1", "cancelled", false)]]) {
      expect(watchTalkProgress({ messages, runs }, "turn-1")).toEqual({
        state: "done",
        reply: "Docs are fine too.",
      });
    }
  });
});

describe("encodeWatchTalk", () => {
  it("speaks words only, cut at a sentence", () => {
    const reply =
      "## Done\n\nI fixed **the build** in [the PR](https://example.com/a).\n\n```sh\nrm -rf x\n```\n";
    const short = encode({ state: "done", reply });
    expect(short).toMatchObject({ state: "done", more: false });
    expect(short.text).toContain("I fixed the build in the PR.");
    expect(short.text).not.toMatch(/https|rm -rf|[*#`[]/);

    const long = encode({ state: "done", reply: "This is a sentence. ".repeat(60) });
    expect(long.text.length).toBeLessThanOrEqual(WATCH_MAX_REPLY);
    expect(long.text.endsWith("sentence.")).toBe(true);
    expect(long.more).toBe(true);

    expect(encode({ state: "done", reply: "```ts\nconst a = 1;\n```" })).toMatchObject({
      text: "Done",
      more: true,
    });
  });

  it("points at the row to answer without reading an approval's command aloud", () => {
    const item = { id: "row", kind: "approval", text: "rm -rf build" } as WatchItem;
    expect(encode({ state: "working" }, { item })).toMatchObject({
      state: "waiting",
      text: "Needs approval",
      itemId: "row",
    });
    expect(
      encode({ state: "working" }, { item: { ...item, kind: "question", text: "Which one?" } }),
    ).toMatchObject({ state: "waiting", text: "Which one?" });
    expect(encode({ state: "done", reply: "Ok" }, { item })).toMatchObject({ state: "done" });
  });

  it("says why a message was not sent, and that it waits for its environment", () => {
    expect(encode({ state: "working" }, { error: "No access" })).toMatchObject({
      state: "failed",
      text: "No access",
    });
    expect(encode({ state: "working" }, { queuedText: "Later" })).toMatchObject({
      state: "queued",
      text: "Later",
    });
  });
});
