import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import {
  type OrchestrationV2Actor,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type TareAutonomyLevel } from "@t3tools/contracts/tareLibrary";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as Agenda from "@t3tools/tare-supervisor/agenda";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as TareCarryOn from "./TareCarryOn.ts";
import * as TareModel from "./TareModel.ts";
import * as TareSupervisor from "./TareSupervisor.ts";

const THREAD = ThreadId.make("thread-1");
const PROJECT = ProjectId.make("project-1");
const SESSION = `t3:${THREAD}`;
const at = DateTime.makeUnsafe("2026-12-22T10:00:00Z");
const runId = (ordinal: number) => RunId.make(`run-${ordinal}`);
const carryOnMessage = (ordinal: number) =>
  MessageId.make(`message:tare-autonomy:${THREAD}:${runId(ordinal)}`);

const item = (ordinal: number, run: number) => ({
  id: TurnItemId.make(`item-${ordinal}`),
  threadId: THREAD,
  runId: runId(run),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: at,
  completedAt: at,
  updatedAt: at,
});

interface Stopped {
  /** Who sent the message the run answers: the developer, or the supervisor's carry-on. */
  readonly by: OrchestrationV2Actor;
  readonly ran?: string;
  readonly says: string;
  readonly status?: OrchestrationV2Run["status"];
}

const setup = Effect.fn("test.setup")(function* (options: {
  readonly level: TareAutonomyLevel;
  /** The model's replies in order; null is a call that fails. */
  readonly replies: ReadonlyArray<object | null>;
  /** What happens while the model is asked. */
  readonly whileAsked?: (turnDial: (next: TareAutonomyLevel) => void) => void;
  /** How the developer works in every project, as the traits they kept say it. */
  readonly everywhere?: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "tare-supervisor-" });
  const claudeHome = path.join(root, "claude");
  const cwd = path.join(root, "acme");
  yield* fs.makeDirectory(cwd, { recursive: true });

  const replies = [...options.replies];
  const prompts: Array<string> = [];
  const sent: Array<{ readonly runId: RunId; readonly text: string }> = [];
  const approved: Array<string> = [];
  const items: Array<OrchestrationV2TurnItem> = [];
  const authors = new Map<MessageId, OrchestrationV2Actor>();
  let level = options.level;
  let held: TareCarryOn.TareCarryOn["Service"] | undefined;
  const decidingWhenAsked: Array<boolean> = [];
  let thread: TareSupervisor.SupervisedThread = {
    id: THREAD,
    projectId: PROJECT,
    archivedAt: null,
    latestRunId: null,
    activeRunId: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    runningSubagentCount: 0,
    tags: [],
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: THREAD,
    },
    cwd,
  };

  const layer = Layer.mergeAll(
    TareCarryOn.layer,
    Agenda.layer({ claudeHome }),
    TareModel.layer.pipe(
      Layer.provide(
        Layer.merge(
          Layer.succeed(
            TextGeneration.TextGeneration,
            TextGenerationOperations.fromRunner("Test", (request) => {
              prompts.push(request.prompt);
              options.whileAsked?.((next) => {
                level = next;
              });
              const reply = replies.shift() ?? null;
              const answer =
                reply === null
                  ? Effect.fail(
                      new TextGenerationError({ operation: "generateStructured", detail: "down" }),
                    )
                  : TextGenerationOperations.decodeJsonReply(
                      request,
                      "Test",
                      JSON.stringify(reply),
                    );
              return (held?.deciding(THREAD) ?? Effect.succeed(false)).pipe(
                Effect.tap((deciding) => Effect.sync(() => void decidingWhenAsked.push(deciding))),
                Effect.andThen(answer),
              );
            }),
          ),
          ServerSettings.layerTest({
            textGenerationModelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: "writer-model",
            },
          }),
        ),
      ),
    ),
  );
  const { supervisor, carryOn } = yield* Effect.all({
    supervisor: TareSupervisor.make({
      claudeHome,
      everywhere: Effect.succeed(options.everywhere ?? ""),
      autonomy: () =>
        Effect.sync(() => ({
          level,
          from: "project" as const,
          supervised: true,
          sessionId: SESSION,
          sessions: [SESSION],
        })),
      threads: {
        events: Stream.empty,
        thread: () => Effect.sync(() => thread),
        history: () => Effect.sync(() => ({ items, opening: null, typedAtSeconds: 0 })),
        author: (_, messageId) => Effect.sync(() => authors.get(messageId) ?? null),
        approve: (_, requestId) => Effect.sync(() => void approved.push(requestId)),
        send: (input) => Effect.sync(() => void sent.push(input)),
      },
    }),
    carryOn: TareCarryOn.TareCarryOn,
  }).pipe(Effect.provide(layer));
  held = carryOn;

  const event = (ordinal: number, stopped: Stopped): OrchestrationV2DomainEvent => ({
    id: EventId.make(`event-${ordinal}-${stopped.status ?? "completed"}`),
    type: "run.updated",
    threadId: THREAD,
    occurredAt: at,
    payload: {
      id: runId(ordinal),
      threadId: THREAD,
      ordinal,
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "any" },
      providerThreadId: null,
      userMessageId:
        stopped.by === "user" ? MessageId.make(`typed-${ordinal}`) : carryOnMessage(ordinal - 1),
      rootNodeId: null,
      activeAttemptId: null,
      status: stopped.status ?? "completed",
      requestedAt: at,
      startedAt: at,
      completedAt: at,
      checkpointId: null,
      contextHandoffId: null,
    },
  });

  /** Run `ordinal` ends as `stopped` says, and the supervisor hears of it. */
  const stop = Effect.fn("test.stop")(function* (ordinal: number, stopped: Stopped) {
    const reported = event(ordinal, stopped);
    if (reported.type !== "run.updated") return;
    authors.set(reported.payload.userMessageId, stopped.by);
    thread = { ...thread, latestRunId: runId(ordinal) };
    const first = items.length;
    items.push({
      ...item(first, ordinal),
      type: "user_message",
      createdBy: stopped.by,
      creationSource: stopped.by === "user" ? "web" : "server",
      messageId: reported.payload.userMessageId,
      inputIntent: "turn_start",
      text: "next",
      attachments: [],
    });
    if (stopped.ran !== undefined) {
      items.push({
        ...item(first + 1, ordinal),
        type: "command_execution",
        input: stopped.ran,
        output: "ok",
      });
    }
    items.push({
      ...item(first + 2, ordinal),
      type: "assistant_message",
      messageId: MessageId.make(`answer-${ordinal}`),
      text: stopped.says,
      streaming: false,
    });
    yield* supervisor.handle(reported);
  });

  const log = fs.readFileString(path.join(claudeHome, "swarm", "supervisor.jsonl")).pipe(
    Effect.orElseSucceed(() => ""),
    Effect.map((text) =>
      text
        .split("\n")
        .filter((line) => line !== "")
        .map((line): Record<string, unknown> => JSON.parse(line)),
    ),
  );

  return {
    supervisor,
    stop,
    event,
    sent,
    approved,
    prompts,
    log,
    continues: Effect.map(carryOn.get(THREAD), (carried) => carried.continues),
    deciding: carryOn.deciding(THREAD),
    decidingWhenAsked,
    change: (next: Partial<TareSupervisor.SupervisedThread>) => {
      thread = { ...thread, ...next };
    },
    turnDial: (next: TareAutonomyLevel) => {
      level = next;
    },
  };
});

const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("TareSupervisor", () => {
  it.effect(
    "accepts an approval at high, and leaves questions and lower levels to the developer",
    () =>
      provided(
        Effect.gen(function* () {
          const asked = (
            id: string,
            kind: "command" | "user_input",
          ): OrchestrationV2DomainEvent => ({
            id: EventId.make(`event-${id}`),
            type: "runtime-request.updated",
            threadId: THREAD,
            occurredAt: at,
            payload: {
              id: RuntimeRequestId.make(id),
              nodeId: NodeId.make("node-1"),
              providerTurnId: null,
              nativeRequestRef: null,
              kind,
              status: "pending",
              responseCapability: {
                type: "live",
                providerSessionId: ProviderSessionId.make("session-1"),
              },
              createdAt: at,
              resolvedAt: null,
            },
          });
          const high = yield* setup({ level: "high", replies: [] });
          yield* high.supervisor.handle(asked("command-1", "command"));
          yield* high.supervisor.handle(asked("question-1", "user_input"));
          expect(high.approved).toEqual(["command-1"]);

          const medium = yield* setup({ level: "medium", replies: [] });
          yield* medium.supervisor.handle(asked("command-2", "command"));
          expect(medium.approved).toEqual([]);
        }),
      ),
  );

  it.effect("tells the reviewer and the judge how the developer works in every project", () =>
    provided(
      Effect.gen(function* () {
        for (const level of ["medium", "high"] as const) {
          const { stop, prompts } = yield* setup({
            level,
            everywhere:
              "How they decide, and what is theirs to decide:\n- Pushing is theirs to decide.",
            replies: [
              level === "medium"
                ? { action: "stop", message: "", why: "done" }
                : { answer: "finished", why: "done" },
            ],
          });
          yield* stop(1, { by: "user", says: "Done, and the tests pass." });
          expect(prompts, level).toHaveLength(1);
          // Each prompt keeps its own stand-in for the missing profile, then the traits.
          expect(prompts[0], level).toContain(
            level === "medium"
              ? "senior engineer who reviews before accepting)\n\n### How they work in every project\n\nLearned from all their projects, not this one alone.\n\nHow they decide"
              : "(no profile yet -- a terse senior engineer)\n\n### How they work in every project\n\nLearned from all their projects, not this one alone. These lines say how they work",
          );
          expect(prompts[0], level).toContain(
            "\n\nHow they decide, and what is theirs to decide:\n- Pushing is theirs to decide.\n",
          );
          expect(prompts[0]?.includes("never by themselves a reason"), level).toBe(
            level === "high",
          );
        }
      }),
    ),
  );

  it.effect("at medium sends what the developer would type, once, and counts it", () =>
    provided(
      Effect.gen(function* () {
        const { stop, event, supervisor, sent, log, continues, prompts } = yield* setup({
          level: "medium",
          replies: [
            { action: "reprompt", message: "run the tests and fix what fails", why: "untested" },
          ],
        });
        yield* stop(1, { by: "user", ran: "pnpm build", says: "Built. I have not run the tests." });
        // The run is reported again when its checkpoint is captured.
        yield* supervisor.handle(event(1, { by: "user", says: "" }));

        expect(sent).toEqual([
          {
            projectId: PROJECT,
            threadId: THREAD,
            runId: runId(1),
            text: "[autonomy -- speaking for the developer while they are away]\n\nrun the tests and fix what fails",
          },
        ]);
        expect(yield* continues).toBe(1);
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain("TOOL: Bash: pnpm build\n  -> ok");
        expect(yield* log).toEqual([
          {
            at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/),
            repo: expect.stringMatching(/acme$/),
            session: SESSION,
            event: "reprompt",
            why: "untested",
            message: "run the tests and fix what fails",
            round: 1,
            level: "medium",
          },
        ]);
      }),
    ),
  );

  it.effect.each([
    {
      name: "a question for the developer",
      reply: { action: "handback", message: "", why: "it asked which database to use" },
      why: "it asked which database to use",
    },
    {
      name: "an instruction that would reach production, whatever the reviewer says",
      reply: { action: "reprompt", message: "deploy to production", why: "it is ready" },
      why: "the next instruction would reach production ('deploy': deploys)",
    },
  ])("at medium hands back $name", ({ reply, why }) =>
    provided(
      Effect.gen(function* () {
        const { stop, sent, log, continues } = yield* setup({ level: "medium", replies: [reply] });
        yield* stop(1, { by: "user", says: "Done with the migration script." });
        expect(sent).toEqual([]);
        expect(yield* continues).toBe(0);
        expect(yield* log).toMatchObject([{ event: "handback", why, level: "medium" }]);
      }),
    ),
  );

  it.effect("at medium reads the conversation's own last words when the reviewer is silent", () =>
    provided(
      Effect.gen(function* () {
        const { stop, sent, log } = yield* setup({ level: "medium", replies: [null, null] });
        yield* stop(1, { by: "user", says: "Next I will add the retry and then the tests." });
        expect(sent.map((message) => message.text)).toEqual([
          expect.stringContaining("Keep going with the work you just described."),
        ]);
        yield* stop(2, { by: "system", says: "Which of the two APIs should I use?" });
        expect(sent).toHaveLength(1);
        expect(yield* log).toMatchObject([
          { event: "reprompt", round: 1 },
          { event: "stop", round: 2, why: expect.stringContaining("it asked you something") },
        ]);
      }),
    ),
  );

  it.effect(
    "hands back after 25 carry-ons in a row, and starts again once the developer types",
    () =>
      provided(
        Effect.gen(function* () {
          const more = { action: "reprompt", message: "continue", why: "more is left" };
          const { stop, sent, log, continues } = yield* setup({
            level: "medium",
            replies: Array.from({ length: 28 }, () => more),
          });
          yield* stop(1, { by: "user", ran: "ls", says: "One down." });
          for (let ordinal = 2; ordinal <= 26; ordinal++) {
            yield* stop(ordinal, { by: "system", ran: "ls", says: "One more down." });
          }
          expect(sent).toHaveLength(25);
          expect(yield* continues).toBe(0);
          expect((yield* log).at(-1)).toMatchObject({
            event: "handback",
            why: "25 reprompts in a row -- handing back",
            round: 26,
          });

          yield* stop(27, { by: "user", ran: "ls", says: "Back to it." });
          expect(sent).toHaveLength(26);
          expect(yield* continues).toBe(1);
          expect((yield* log).at(-1)).toMatchObject({ event: "reprompt", round: 1 });
        }),
      ),
  );

  it.effect("at high carries on with the judge's reason, and lets a third repeat wait", () =>
    provided(
      Effect.gen(function* () {
        const again = {
          answer: "continue",
          approach: "direct",
          why: "the failing import test is left",
        };
        const { stop, sent, log, continues } = yield* setup({
          level: "high",
          replies: [again, again, again],
        });
        yield* stop(1, { by: "user", ran: "pnpm test", says: "One test still fails." });
        yield* stop(2, { by: "system", ran: "pnpm test", says: "It still fails." });
        expect(sent.map((message) => message.text)).toEqual([
          "[autonomy -- speaking for the developer while they are away]\n\ncontinue -- the failing import test is left",
          "[autonomy -- speaking for the developer while they are away]\n\ncontinue -- the failing import test is left",
        ]);
        expect(yield* continues).toBe(2);

        yield* stop(3, { by: "system", ran: "pnpm test", says: "It still fails." });
        expect(sent).toHaveLength(2);
        expect(yield* continues).toBe(0);
        expect(yield* log).toMatchObject([
          {
            event: "reprompt",
            answer: "continue",
            round: 1,
            level: "high",
            where: "tab",
            by: "router",
          },
          { event: "reprompt", round: 2 },
          {
            event: "waiting",
            answer: "waiting",
            why: "not saying it a third time: the failing import test is left",
            round: 3,
          },
        ]);
      }),
    ),
  );

  it.effect("at high hands back a conversation that was carried on twice and ran nothing", () =>
    provided(
      Effect.gen(function* () {
        const { stop, sent, log, prompts } = yield* setup({
          level: "high",
          replies: [
            { answer: "continue", why: "the release notes are left" },
            { answer: "recommendation", why: "it offered two ways to word them" },
          ],
        });
        yield* stop(1, { by: "user", ran: "git log", says: "Notes are not written yet." });
        yield* stop(2, { by: "system", says: "I can write them when you say so." });
        yield* stop(3, { by: "system", says: "Waiting for your word." });
        expect(sent).toHaveLength(2);
        expect(prompts).toHaveLength(2);
        expect((yield* log).at(-1)).toMatchObject({
          event: "handback",
          why: "it was told to carry on and ran nothing, 2 times running: Waiting for your word.",
          round: 3,
          level: "high",
          where: "tab",
        });
      }),
    ),
  );

  it.effect("stops carrying on when a run is interrupted or the developer starts one", () =>
    provided(
      Effect.gen(function* () {
        const more = { action: "reprompt", message: "continue", why: "more is left" };
        const { stop, event, supervisor, continues } = yield* setup({
          level: "medium",
          replies: [more, more],
        });
        yield* stop(1, { by: "user", says: "Half done." });
        expect(yield* continues).toBe(1);
        yield* supervisor.handle(event(2, { by: "system", says: "", status: "interrupted" }));
        expect(yield* continues).toBe(0);

        yield* stop(3, { by: "user", says: "Half done again." });
        expect(yield* continues).toBe(1);
        yield* stop(4, { by: "user", says: "", status: "running" });
        expect(yield* continues).toBe(0);
      }),
    ),
  );

  it.effect.each(["normal", "high"] as const)(
    "sends nothing when the dial is turned to %s while the reviewer is asked",
    (turned) =>
      provided(
        Effect.gen(function* () {
          const { stop, sent, continues } = yield* setup({
            level: "medium",
            replies: [{ action: "reprompt", message: "continue", why: "more is left" }],
            whileAsked: (turnDial) => turnDial(turned),
          });
          yield* stop(1, { by: "user", says: "Half done." });
          expect(sent).toEqual([]);
          expect(yield* continues).toBe(0);
        }),
      ),
  );

  it.effect("says it is deciding while the model is asked, and not after", () =>
    provided(
      Effect.gen(function* () {
        const { stop, deciding, decidingWhenAsked } = yield* setup({
          level: "medium",
          replies: [{ action: "stop", message: "", why: "it is finished" }],
        });
        yield* stop(1, { by: "user", says: "Half done." });
        expect(decidingWhenAsked).toEqual([true]);
        expect(yield* deciding).toBe(false);
      }),
    ),
  );

  it.effect("does not answer a stop from before it started, however late it is reported", () =>
    provided(
      Effect.gen(function* () {
        // The server restarted after run 1 completed; its checkpoint report arrives now.
        yield* TestClock.setTime(DateTime.toEpochMillis(at) + 60_000);
        const { stop, sent, prompts, continues } = yield* setup({
          level: "high",
          replies: [{ answer: "next", why: "more is left" }],
        });
        yield* stop(1, { by: "user", says: "Next I will add the retry." });
        expect(prompts).toEqual([]);
        expect(sent).toEqual([]);
        expect(yield* continues).toBe(0);
      }),
    ),
  );

  it.effect("leaves alone a stop that is not the supervisor's to answer", () =>
    provided(
      Effect.gen(function* () {
        const { stop, change, turnDial, sent, prompts, log } = yield* setup({
          level: "high",
          replies: [],
        });
        const ending = { by: "user", says: "Next I will add the retry." } as const;

        change({
          lineage: {
            parentThreadId: THREAD,
            relationshipToParent: "subagent",
            rootThreadId: THREAD,
          },
        });
        yield* stop(1, ending);
        change({
          lineage: {
            parentThreadId: null,
            relationshipToParent: null,
            rootThreadId: THREAD,
          },
          tags: ["orchestrator"],
        });
        yield* stop(2, ending);
        change({ tags: [], runningSubagentCount: 1 });
        yield* stop(3, ending);
        change({
          runningSubagentCount: 0,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("approval-1"),
            kind: "command",
            createdAt: at,
          },
        });
        yield* stop(4, ending);
        change({ pendingRuntimeRequest: null });
        // A run that failed, on a usage limit or anything else, is not a stop to carry on from.
        yield* stop(5, { ...ending, status: "failed" });
        turnDial("normal");
        yield* stop(6, ending);

        expect(prompts).toEqual([]);
        expect(sent).toEqual([]);
        expect(yield* log).toEqual([]);
      }),
    ),
  );
});
