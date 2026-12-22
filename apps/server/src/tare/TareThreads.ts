/**
 * What tare adds to a conversation Tare3 runs. The Claude adapter reads `forQuery` when it opens a
 * process, so a change there reaches the next process and never restarts a running one;
 * `turnContext` and `preToolUse` are asked each time and fan out to `TareContributors`.
 */
import * as NodeOS from "node:os";

import {
  TARE_ORCHESTRATOR_THREAD_TAG,
  tareMemoryAttention,
  type TareMemoryList,
} from "@t3tools/contracts";
import * as LocalIssueTracker from "@t3tools/issue-tracker-local/server/LocalIssueTracker";
import {
  buildOrchestratorBrief,
  parseReadyCache,
  projectMemory,
  standingNotes,
  type BriefTicket,
} from "@t3tools/tare-library/orchestratorBrief";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { MCP_APP_MODEL_CONTEXT_MAX_BYTES } from "../mcpApps/McpAppModelContext.ts";
import * as TareContributors from "./TareContributors.ts";
import type {
  TareContextEntry,
  TareContributor,
  TareContributorError,
  TareThread,
  TareToolDenial,
} from "./TareContributors.ts";
import * as TareEngine from "./TareEngine.ts";

export type { TareThread } from "./TareContributors.ts";

/** tare's MCP server as the SDK takes it (`orchestrator.prepare` writes the same to `mcp.json`). */
export interface TareStdioServer {
  readonly type: "stdio";
  readonly command: string;
  readonly args: Array<string>;
  readonly env: Record<string, string>;
}

export interface TareQueryAdditions {
  readonly environment: Readonly<Record<string, string>>;
  readonly mcpServers: Readonly<Record<string, TareStdioServer>>;
  readonly disallowedTools: ReadonlyArray<string>;
  /** Appended to the system prompt; empty when the thread is not an orchestrator. */
  readonly instructions: string;
  /** Whether `preToolUse` can refuse a call, so a process that it cannot never asks. */
  readonly guardsTools: boolean;
}

export const TARE_MCP_SERVER = "tare";

/**
 * `start` caps a new session's autonomy at the level of tare's router (`orchestrator._cap` reads
 * the router's `session.json`), and at `high` when no router has run, so it would let a Tare3
 * orchestrator start sessions above the developer's dial. T3's own thread tools start work here.
 */
export const TARE_MCP_DENIED_TOOLS: ReadonlyArray<string> = [`mcp__${TARE_MCP_SERVER}__start`];

const NOTHING: TareQueryAdditions = {
  environment: {},
  mcpServers: {},
  disallowedTools: [],
  instructions: "",
  guardsTools: false,
};

export function isOrchestratorThread(thread: Pick<TareThread, "tags">) {
  return thread.tags?.includes(TARE_ORCHESTRATOR_THREAD_TAG) === true;
}

/**
 * Whether a conversation follows tare's autonomy dial. One an agent started for itself (a
 * subagent, a delegated task, a workflow step) does not: the dial is the developer's say over
 * their own conversations, and a child carried on at `high` would run on with nobody watching it.
 */
export function followsAutonomyDial(thread: TareThread): boolean {
  return (
    thread.lineage?.relationshipToParent !== "subagent" &&
    thread.lineage?.workflowStep !== true &&
    thread.delegatedFrom == null
  );
}

/**
 * `tare.term.start`'s environment: `TARE_PANEL_SESSION` puts the session on the dial at
 * `SessionStart` and `TARE_PANEL_SCOPE` says which project's dial it follows, the stop cap lets a
 * long run carry on, `TARE_STATION=project` marks an orchestrator. Off the dial both panel
 * variables are blank, so inherited ones can neither join the session nor lend it a scope.
 */
export function tareSessionEnvironment(input: {
  readonly nativeThreadId: string;
  readonly projectId: string | null;
  readonly orchestrator: boolean;
  readonly followsDial: boolean;
}): Record<string, string> {
  return {
    ...(input.followsDial
      ? {
          TARE_PANEL_SESSION: input.nativeThreadId,
          TARE_PANEL_SCOPE: input.projectId ?? "",
          CLAUDE_CODE_STOP_HOOK_BLOCK_CAP: "60",
        }
      : { TARE_PANEL_SESSION: "", TARE_PANEL_SCOPE: "" }),
    ...(input.orchestrator ? { TARE_STATION: "project" } : {}),
  };
}

export class TareThreads extends Context.Service<
  TareThreads,
  {
    readonly forQuery: (input: {
      readonly thread: TareThread;
      readonly cwd: string | null;
      readonly nativeThreadId: string;
    }) => Effect.Effect<TareQueryAdditions>;
    /** False while no contributor has anything to say, so a caller can skip reading for it. */
    readonly hasTurnContext: boolean;
    /** What tare puts ahead of a message, as `appContext` entries; nothing when nothing applies. */
    readonly turnContext: (input: {
      readonly thread: TareThread;
      readonly threadId: string;
      readonly driver: string;
      /** The provider's own id for the conversation, once it has one. */
      readonly nativeThreadId: string | null;
      readonly cwd: string | null;
      readonly prompt: string;
    }) => Effect.Effect<ReadonlyArray<TareContextEntry>>;
    /** Asked before a Claude tool call runs; the first contributor to refuse it decides. */
    readonly preToolUse: (input: {
      readonly thread: TareThread;
      readonly threadId: string;
      readonly tool: string;
      readonly input: unknown;
      readonly cwd: string | null;
    }) => Effect.Effect<TareToolDenial | null>;
  }
>()("t3/tare/TareThreads") {}

/** An entry the adapters can send: a key that is safe inside a tag, and no more than a note holds. */
function sendable(entry: TareContextEntry): ReadonlyArray<TareContextEntry> {
  if (entry.text.trim() === "") return [];
  const key = entry.key.replace(/[^\w.-]/g, "_");
  const bytes = Buffer.from(entry.text);
  if (bytes.byteLength <= MCP_APP_MODEL_CONTEXT_MAX_BYTES) return [{ key, text: entry.text }];
  const cut = bytes.subarray(0, MCP_APP_MODEL_CONTEXT_MAX_BYTES).toString();
  const lastLine = cut.lastIndexOf("\n");
  // A cut inside a character decodes to U+FFFD; whole lines never end in one.
  return [{ key, text: lastLine > 0 ? cut.slice(0, lastLine) : cut.replace(/\uFFFD+$/, "") }];
}

export const make = Effect.fn("TareThreads.make")(function* (options: {
  readonly claudeHome: string;
  /** `orchestrator.tare_bin`: the real tare, which a stale one on PATH can shadow. */
  readonly tareBin: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const library = yield* TareLibrary.TareLibrary;
  const engine = yield* TareEngine.TareEngine;
  const contributors = yield* TareContributors.TareContributors;
  const stationDir = path.join(options.claudeHome, "tare", "orchestrator");
  const notesPath = path.join(stationDir, "notes.log");

  const readText = (file: string) =>
    fs.readFileString(file).pipe(Effect.option, Effect.map(Option.getOrNull));

  // Local tickets live beside the project; a project on a tracker has no such folder.
  const localTickets = Effect.fn("TareThreads.localTickets")(function* (cwd: string) {
    const dir = path.join(cwd, ".tare", "tickets");
    if (!(yield* fs.exists(dir))) return null;
    const open = new Set(
      LocalIssueTracker.STATES.filter((s) => s.category === "open").map((s) => s.name),
    );
    const tickets: BriefTicket[] = [];
    for (const name of yield* fs.readDirectory(dir)) {
      const number = /^(\d+)\.md$/.exec(name)?.[1];
      if (number === undefined) continue;
      const text = yield* readText(path.join(dir, name));
      const ticket = text === null ? null : LocalIssueTracker.parse(Number(number), text);
      if (ticket !== null && open.has(ticket.state)) {
        tickets.push({ key: `T-${ticket.number}`, title: ticket.title, state: ticket.state });
      }
    }
    return tickets.toSorted((a, b) => Number(b.key.slice(2)) - Number(a.key.slice(2)));
  });

  const brief = Effect.fn("TareThreads.brief")(function* (cwd: string, tareTools: boolean) {
    const project = path.basename(cwd);
    const memory = yield* library.listMemory.pipe(
      Effect.orElseSucceed((): TareMemoryList => ({ entries: [], proposals: [] })),
    );
    return buildOrchestratorBrief({
      project,
      tareTools,
      tickets: yield* localTickets(cwd),
      ready: parseReadyCache(yield* readText(path.join(stationDir, "ready.json"))),
      memory: projectMemory(memory.entries, project),
      attention: tareMemoryAttention(memory),
      notes: standingNotes({
        log: (yield* readText(notesPath)) ?? "",
        logPath: notesPath,
        project,
      }),
    });
  });

  // Its Python hook, when one is registered, is read at each call: a process outlives a change.
  const contribution = <A>(
    contributor: TareContributor,
    driver: string,
    ask: () => Effect.Effect<A, TareContributorError>,
    nothing: A,
  ) =>
    engine.runs({ area: contributor.area, replaces: contributor.replaces, driver }).pipe(
      Effect.flatMap((runs) => (runs ? Effect.suspend(ask) : Effect.succeed(nothing))),
      Effect.catchCause((cause) =>
        Effect.logWarning("tare contributor failed", {
          contributor: contributor.name,
          cause,
        }).pipe(Effect.as(nothing)),
      ),
    );

  const turnContext: TareThreads["Service"]["turnContext"] = Effect.fn("TareThreads.turnContext")(
    function* (input) {
      const context = {
        thread: input.thread,
        threadId: input.threadId,
        projectId: input.thread.projectId ?? null,
        driver: input.driver,
        cwd: input.cwd,
        prompt: input.prompt,
        sessionId:
          input.driver === TareEngine.CLAUDE_DRIVER && input.nativeThreadId !== null
            ? input.nativeThreadId
            : `t3:${input.threadId}`,
      };
      const entries = yield* Effect.forEach(
        contributors,
        (contributor) => {
          const ask = contributor.turnContext;
          return ask === undefined
            ? Effect.succeed<ReadonlyArray<TareContextEntry>>([])
            : contribution(contributor, input.driver, () => ask(context), []);
        },
        { concurrency: "unbounded" },
      );
      return entries.flat().flatMap(sendable);
    },
  );

  const preToolUse: TareThreads["Service"]["preToolUse"] = Effect.fn("TareThreads.preToolUse")(
    function* (input) {
      for (const contributor of contributors) {
        const ask = contributor.preToolUse;
        if (ask === undefined) continue;
        const denial = yield* contribution(
          contributor,
          TareEngine.CLAUDE_DRIVER,
          () => ask(input),
          null,
        );
        if (denial !== null) return denial;
      }
      return null;
    },
  );

  const always = (input: Parameters<TareThreads["Service"]["forQuery"]>[0]) => ({
    ...NOTHING,
    environment: {
      ...tareSessionEnvironment({
        nativeThreadId: input.nativeThreadId,
        projectId: input.thread.projectId ?? null,
        orchestrator: isOrchestratorThread(input.thread),
        followsDial: followsAutonomyDial(input.thread),
      }),
      ...engine.standDownEnvironment(),
    },
    guardsTools: contributors.some(
      (contributor) => contributor.preToolUse !== undefined && engine.isNative(contributor.area),
    ),
  });

  const forQuery = Effect.fn("TareThreads.forQuery")(
    function* (input: Parameters<TareThreads["Service"]["forQuery"]>[0]) {
      const base = always(input);
      if (!isOrchestratorThread(input.thread) || input.cwd === null) return base;
      const tareTools = yield* fs.exists(options.tareBin);
      const additions: TareQueryAdditions = {
        ...base,
        mcpServers: tareTools
          ? {
              [TARE_MCP_SERVER]: {
                type: "stdio",
                command: options.tareBin,
                args: ["mcp"],
                env: { TARE_STATION: "project" },
              },
            }
          : {},
        disallowedTools: tareTools ? TARE_MCP_DENIED_TOOLS : [],
        instructions: yield* brief(input.cwd, tareTools),
      };
      return additions;
    },
    // tare is an addition: a conversation starts without it rather than not at all.
    (effect, input) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("tare additions unavailable", { cause }).pipe(Effect.as(always(input))),
        ),
      ),
  );

  return TareThreads.of({
    forQuery,
    hasTurnContext: contributors.some(
      (contributor) => contributor.turnContext !== undefined && engine.isNative(contributor.area),
    ),
    turnContext,
    preToolUse,
  });
});

/**
 * tare itself at `~/.local/bin/tare`. Needs the `TareLibrary` the rest of the server reads, and
 * brings the engine with it for whoever else asks what is native.
 */
export const layer = Layer.effect(
  TareThreads,
  Effect.gen(function* () {
    const path = yield* Path.Path;
    return yield* make({
      claudeHome: yield* TareEngine.tareHome,
      tareBin: path.join(NodeOS.homedir(), ".local", "bin", "tare"),
    });
  }),
).pipe(Layer.provide(TareContributors.layer), Layer.provideMerge(TareEngine.layer));
