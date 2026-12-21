/**
 * What tare adds to a Claude conversation Tare3 starts, the way tare's own UI starts one
 * (`tare.term.start`): the variables its hooks read, and for a project's orchestrator the station
 * brief and tare's MCP server. Read by the Claude adapter when it opens a process, so a change
 * reaches the next process and never restarts a running one.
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
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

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
};

export function isOrchestratorThread(thread: Pick<TareThread, "tags">) {
  return thread.tags?.includes(TARE_ORCHESTRATOR_THREAD_TAG) === true;
}

/** What `forQuery` reads of a conversation. */
export interface TareThread {
  readonly tags?: ReadonlyArray<string> | undefined;
  /** The project the conversation belongs to; it scopes the autonomy dial the conversation follows. */
  readonly projectId?: string | undefined;
  readonly lineage?:
    | {
        readonly relationshipToParent: "fork" | "subagent" | null;
        readonly workflowStep?: boolean | undefined;
      }
    | undefined;
  readonly delegatedFrom?: unknown;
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
  }
>()("t3/tare/TareThreads") {}

export const make = Effect.fn("TareThreads.make")(function* (options: {
  readonly claudeHome: string;
  /** `orchestrator.tare_bin`: the real tare, which a stale one on PATH can shadow. */
  readonly tareBin: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const library = yield* TareLibrary.make({ claudeHome: options.claudeHome });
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

  const forQuery = Effect.fn("TareThreads.forQuery")(
    function* (input: Parameters<TareThreads["Service"]["forQuery"]>[0]) {
      const orchestrator = isOrchestratorThread(input.thread);
      const environment = tareSessionEnvironment({
        nativeThreadId: input.nativeThreadId,
        projectId: input.thread.projectId ?? null,
        orchestrator,
        followsDial: followsAutonomyDial(input.thread),
      });
      if (!orchestrator || input.cwd === null) return { ...NOTHING, environment };
      const tareTools = yield* fs.exists(options.tareBin);
      const additions: TareQueryAdditions = {
        environment,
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
          Effect.logWarning("tare additions unavailable", { cause }).pipe(
            Effect.as({
              ...NOTHING,
              environment: tareSessionEnvironment({
                nativeThreadId: input.nativeThreadId,
                projectId: input.thread.projectId ?? null,
                orchestrator: isOrchestratorThread(input.thread),
                followsDial: followsAutonomyDial(input.thread),
              }),
            }),
          ),
        ),
      ),
  );

  return TareThreads.of({ forQuery });
});

/** `TARE_HOME`, else `~/.claude`, as `TareLibraryHome`; tare itself at `~/.local/bin/tare`. */
export const layer = Layer.effect(
  TareThreads,
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const override = yield* Config.option(Config.NonEmptyString("TARE_HOME"));
    const home = NodeOS.homedir();
    return yield* make({
      claudeHome: Option.getOrElse(
        Option.filter(override, (value) => value.trim() !== ""),
        () => path.join(home, ".claude"),
      ),
      tareBin: path.join(home, ".local", "bin", "tare"),
    });
  }),
);
