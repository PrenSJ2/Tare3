import {
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import type * as Tool from "effect/ai/Tool";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as ProjectStore from "../../../orchestration-v2/ProjectStore.ts";
import * as TareMemoryRoots from "../../../tare/TareMemoryRoots.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { idleThreadProjection, liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as TareMemoryHandlers from "./handlers.ts";
import { TareMemoryToolkit } from "./tools.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const PROJECT_ID = ProjectId.make("project-1");
const THREAD_ID = ThreadId.make("thread-1");
const RUN_ID = RunId.make("run-1");

const scope = (
  caller: Pick<McpInvocationContext.McpInvocationScope, "thread" | "client">,
): McpInvocationContext.McpInvocationScope => ({
  environmentId: ENVIRONMENT_ID,
  requestNamespace: "provider-session-1",
  capabilities: new Set(),
  issuedAt: 1,
  ...caller,
});

const fromThread = scope({
  thread: {
    threadId: THREAD_ID,
    providerSessionId: "provider-session-1",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
});

/** The toolkit over the Python's fixture brain, called from a thread in a project named `shop`. */
const makeHarness = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-memory-toolkit-" });
  yield* fs.copy(
    path.join(
      import.meta.dirname,
      "../../../../../../packages/tare-library/test/fixtures/memory/before",
    ),
    home,
  );
  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "t3-mcp-tare-memory-",
    name: "mcp-tare-memory",
  });
  const layerSeed = Layer.effectDiscard(
    Effect.gen(function* () {
      const createdAt = "2026-08-01T00:00:00.000Z";
      yield* (yield* ProjectStore.ProjectStoreV2).apply({
        sequence: 1,
        eventId: EventId.make("seed:project:tare-memory"),
        aggregateKind: "project",
        aggregateId: PROJECT_ID,
        occurredAt: createdAt,
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId: PROJECT_ID,
          title: "Shop",
          // Not a repository, so the folder's own name is the project's.
          workspaceRoot: path.join(home, "shop"),
          defaultModelSelection: null,
          scripts: [],
          createdAt,
          updatedAt: createdAt,
        },
      });
      const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
        {
          id: EventId.make("seed:thread:tare-memory"),
          type: "thread.created",
          threadId: THREAD_ID,
          occurredAt: DateTime.makeUnsafe(0),
          payload: idleThreadProjection({ ...liveThreadShell(THREAD_ID), projectId: PROJECT_ID })
            .thread,
        },
        {
          id: EventId.make("seed:run:tare-memory"),
          type: "run.created",
          threadId: THREAD_ID,
          runId: RUN_ID,
          occurredAt: DateTime.makeUnsafe(0),
          payload: {
            id: RUN_ID,
            threadId: THREAD_ID,
            ordinal: 1,
            providerInstanceId: ProviderInstanceId.make("codex"),
            modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
            providerThreadId: null,
            userMessageId: MessageId.make("msg:tare-memory:1"),
            rootNodeId: null,
            activeAttemptId: null,
            status: "running",
            requestedAt: DateTime.makeUnsafe(0),
            startedAt: null,
            completedAt: null,
            checkpointId: null,
            contextHandoffId: null,
          },
        },
      ];
      yield* (yield* EventSink.EventSinkV2).write({ events });
    }),
  );
  const layerLibrary = TareLibrary.layer({ claudeHome: home });
  const layerMemory = TareMemoryRoots.layer.pipe(
    Layer.provideMerge(TareMemory.layer),
    Layer.provideMerge(layerLibrary),
  );
  const built = yield* Layer.build(
    McpToolAccess.HandlersLayer.layer(TareMemoryHandlers.layer).pipe(
      Layer.provideMerge(layerMemory),
      Layer.provideMerge(layerSeed.pipe(Layer.provideMerge(layerBase))),
    ),
  );
  const toolkit = yield* TareMemoryToolkit.pipe(Effect.provideContext(built));
  const call = <Name extends keyof typeof TareMemoryToolkit.tools>(
    name: Name,
    params: Parameters<typeof toolkit.handle<Name>>[1],
    caller = fromThread,
  ) =>
    toolkit.handle(name, params).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((chunk) => chunk.at(-1)!),
      Effect.provideService(McpInvocationContext.McpInvocationContext, caller),
      Effect.provideContext(built),
    );
  const ok = <Name extends keyof typeof TareMemoryToolkit.tools>(
    name: Name,
    params: Parameters<typeof toolkit.handle<Name>>[1],
  ) =>
    call(name, params).pipe(
      Effect.map((last) => last.result as Tool.Success<(typeof TareMemoryToolkit.tools)[Name]>),
    );
  const library = yield* TareLibrary.TareLibrary.pipe(Effect.provideContext(built));
  return { call, ok, library };
}).pipe(Effect.provide(NodeServices.layer));

describe("tare memory toolkit", () => {
  it("gives an agent no way to keep, reject, save or forget", () => {
    expect(Object.keys(TareMemoryToolkit.tools)).toEqual([
      "tare_recall",
      "tare_memory_page",
      "tare_propose_memory",
    ]);
  });

  it.effect("searches from the thread's project, in pages, and reads one finding in full", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { call, ok } = yield* makeHarness;
        const first = yield* ok("tare_recall", { query: "cache", limit: 2 });
        expect(first.results).toHaveLength(2);
        expect(first.nextOffset).toBe(2);
        const second = yield* ok("tare_recall", { query: "cache", limit: 2, offset: 2 });
        expect(second.results.map((hit) => hit.name)).not.toEqual(
          expect.arrayContaining(first.results.map((hit) => hit.name)),
        );
        // Another project's finding is still found, and says so.
        const every = yield* ok("tare_recall", { query: "cache", limit: 10 });
        expect(every.nextOffset).toBeNull();
        expect(every.results.find((hit) => hit.name === "billing-cache-ttl")).toMatchObject({
          anotherProject: true,
        });
        expect(
          every.results.find((hit) => hit.name === "shop-cache-was-sqlite"),
        ).not.toHaveProperty("anotherProject");

        const read = yield* ok("tare_recall", { name: "billing-cache-ttl" });
        expect(read.entry).toMatchObject({
          name: "billing-cache-ttl",
          projects: ["billing"],
          body: expect.stringContaining("drops rows after an hour"),
          truncated: false,
        });
        expect(read.entry).not.toHaveProperty("related");
        // What links to it, and what it links to, by name.
        const linked = yield* ok("tare_recall", {
          name: "the-cache-in-src-cache-py-holds-4-000-rows",
        });
        expect(linked.entry?.related).toEqual(
          expect.arrayContaining(["guide-explains-the-cache", "shop-config-is-toml"]),
        );
        expect((yield* call("tare_recall", { name: "no-such-finding" })).isFailure).toBe(true);
      }),
    ),
  );

  it.effect("reads the thread's project as one page that cites each finding it states", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { call, ok } = yield* makeHarness;
        const own = yield* ok("tare_memory_page", {});
        expect(own.text).toMatch(/^# Project: shop\n/);
        expect(own.text).toContain("[shop-config-is-toml]");
        // Replaced by a later finding, so no longer stated.
        expect(own.text).not.toContain("[shop-cache-was-sqlite]");
        expect(own.text).not.toContain("[billing-cache-ttl]");
        expect(own.pages).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ page: "shop", kind: "project" }),
            expect.objectContaining({ page: "billing", kind: "project" }),
            expect.objectContaining({ page: "toml", kind: "tool" }),
          ]),
        );
        const other = yield* ok("tare_memory_page", { page: "Billing" });
        expect(other.text).toContain("[billing-cache-ttl]");
        expect((yield* call("tare_memory_page", { page: "no-such-page" })).isFailure).toBe(true);
      }),
    ),
  );

  it.effect("files a card under the thread's project, counts the sighting, and keeps nothing", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ok, library } = yield* makeHarness;
        const before = yield* library.listMemory;
        const result = yield* ok("tare_propose_memory", {
          text: "The checkout service retries a failed charge 30 times.",
          evidence: "it retries the charge twice more and then gives up",
        });
        expect(result.kind).toBe("finding");
        expect(result.message).toContain("Raised in 1 of the 3 conversations it takes");
        expect(result.unsupported).toEqual(["30"]);
        const after = yield* library.listMemory;
        expect(after.entries.map((entry) => entry.name)).toEqual(
          before.entries.map((entry) => entry.name),
        );
        expect(after.proposals.find((proposal) => proposal.id.startsWith(result.id))).toMatchObject(
          {
            kind: "finding",
            scope: "project",
            projects: ["shop"],
            by: "session",
            source: `t3:${THREAD_ID}`,
          },
        );

        const preference = yield* ok("tare_propose_memory", {
          text: "Name migrations with a date prefix.",
          evidence: "always put the date first in a migration's name",
          when: ["migration"],
          scope: "universal",
        });
        expect(preference.kind).toBe("preference");
        const contest = yield* ok("tare_propose_memory", {
          text: "The cache now holds 9,000 rows.",
          evidence: "MAX_ROWS = 9000",
          contests: "billing-cache-ttl",
        });
        expect(contest.kind).toBe("contest");
        // A contest changes something saved, so it is never kept without the developer.
        expect(contest.message).toContain("The developer keeps or rejects it");
      }),
    ),
  );

  it.effect("refuses a proposal from a client that is no thread", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { call, library } = yield* makeHarness;
        const before = (yield* library.listMemory).proposals.length;
        const refused = yield* call(
          "tare_propose_memory",
          { text: "Remember this.", evidence: "remember this" },
          scope({
            thread: undefined,
            client: { sessionId: "client-1", label: "Outside", access: "full-access" },
          }),
        );
        expect(refused.isFailure).toBe(true);
        expect((yield* library.listMemory).proposals).toHaveLength(before);
      }),
    ),
  );
});
