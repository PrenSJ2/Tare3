import type { RunId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  OrchestrationV2RunAttempt,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as ProcessRunner from "../processRunner.ts";

/** Names the turn item that holds a run's shell command and its output. */
export const USER_SHELL_COMMAND_SIGNAL = "user-shell-command";

/** Long enough for a build or a test file; a server that never exits is what a terminal is for. */
const TIMEOUT = "5 minutes";
const MAX_OUTPUT_CHARS = 64_000;
/** Shells that take `exec 2>&1`; any other login shell falls back to /bin/sh. */
const POSIX_SHELL = /\/(?:ba|z|da|k)?sh$/u;

export interface UserShellCommandResult {
  readonly output: string;
  readonly exitCode: number;
}

/**
 * Runs what the person typed after `!` in their own shell, with both streams as one, in order.
 * It keeps the end of long output: that is where a failing command says why.
 */
export const runUserShellCommand = Effect.fn("runUserShellCommand")(function* (input: {
  readonly processRunner: {
    readonly run: (
      input: ProcessRunner.ProcessRunInput,
    ) => Effect.Effect<ProcessRunner.ProcessRunOutput, ProcessRunner.ProcessRunError>;
  };
  readonly command: string;
  readonly cwd: string;
}) {
  const windows = yield* HostProcess.isWindows;
  const loginShell = yield* Config.String("SHELL").pipe(Config.withDefault(""), Effect.orDie);
  const shell = windows ? "cmd.exe" : POSIX_SHELL.test(loginShell) ? loginShell : "/bin/sh";
  const decoder = new TextDecoder();
  let tail = "";
  let dropped = false;
  const result = yield* input.processRunner
    .run({
      command: shell,
      args: [windows ? `${input.command} 2>&1` : `exec 2>&1\n${input.command}`],
      shell: true,
      cwd: input.cwd,
      stdin: "",
      timeout: TIMEOUT,
      timeoutBehavior: "timedOutResult",
      outputMode: "truncate",
      // The run's own buffers are dropped on a timeout, so the tail is kept here.
      onStdoutChunk: (chunk) => {
        tail += decoder.decode(chunk, { stream: true });
        if (tail.length > MAX_OUTPUT_CHARS) {
          tail = tail.slice(-MAX_OUTPUT_CHARS);
          dropped = true;
        }
      },
    })
    .pipe(Effect.result);
  const notes = [
    dropped ? "[earlier output not kept]" : "",
    tail.trimEnd(),
    result._tag === "Failure"
      ? `Could not run the command: ${result.failure.message}`
      : result.success.timedOut
        ? "[stopped after 5 minutes; use a terminal for commands that keep running]"
        : "",
  ].filter((part) => part !== "");
  return {
    output: notes.join("\n"),
    exitCode:
      result._tag === "Failure" ? 127 : result.success.timedOut ? 124 : (result.success.code ?? 1),
  } satisfies UserShellCommandResult;
});

type UserShellCommandItem = Extract<OrchestrationV2TurnItem, { type: "command_execution" }>;

const MAX_NOTE_COMMANDS = 10;
const MAX_NOTE_OUTPUT_CHARS = 4_000;

/**
 * Runs since the agent last finished a turn that never reached a provider: the ones a `! command`
 * could have made. A turn start loads only recent items, so it reads these runs' items by id.
 * In an ordinary exchange the previous run was the agent's, and there are none.
 */
export function runsSinceLastToldTurn(input: {
  readonly currentRunId: RunId;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly providerTurns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "runAttemptId" | "status">
  >;
  readonly attempts: ReadonlyArray<Pick<OrchestrationV2RunAttempt, "id" | "runId">>;
  readonly compactionMessageIds: ReadonlySet<string>;
}): ReadonlyArray<RunId> {
  const runIdOfAttempt = new Map(input.attempts.map((attempt) => [attempt.id, attempt.runId]));
  const reachedProvider = new Set<RunId>();
  const told = new Set<RunId>();
  for (const turn of input.providerTurns) {
    const runId = turn.runAttemptId === null ? undefined : runIdOfAttempt.get(turn.runAttemptId);
    if (runId === undefined) continue;
    reachedProvider.add(runId);
    if (turn.status === "completed") told.add(runId);
  }
  let lastToldRequest = Number.NEGATIVE_INFINITY;
  for (const run of input.runs) {
    if (
      run.status !== "rolled_back" &&
      told.has(run.id) &&
      !input.compactionMessageIds.has(run.userMessageId)
    ) {
      lastToldRequest = Math.max(lastToldRequest, DateTime.toEpochMillis(run.requestedAt));
    }
  }
  return input.runs
    .filter(
      (run) =>
        run.id !== input.currentRunId &&
        run.status === "completed" &&
        !reachedProvider.has(run.id) &&
        lastToldRequest <= DateTime.toEpochMillis(run.requestedAt),
    )
    .toSorted((left, right) => left.ordinal - right.ordinal)
    .slice(-MAX_NOTE_COMMANDS)
    .map((run) => run.id);
}

/** The person's own commands among `items`, oldest first. */
export function userShellCommands(
  items: ReadonlyArray<OrchestrationV2TurnItem>,
): ReadonlyArray<UserShellCommandItem> {
  return items
    .filter(
      (item): item is UserShellCommandItem =>
        item.type === "command_execution" && item.ranBy === "user",
    )
    .toSorted(
      (left, right) =>
        DateTime.toEpochMillis(left.updatedAt) - DateTime.toEpochMillis(right.updatedAt),
    );
}

/** Bounds commands and output to protect the context budget; the newest commands are kept. */
export function userShellCommandsNote(commands: ReadonlyArray<UserShellCommandItem>): string {
  return [
    "Note: since your last turn the user ran these shell commands themselves in this thread's folder. Each is shown with its exit code and the end of its output:",
    ...commands.slice(-MAX_NOTE_COMMANDS).map((command) => {
      const output = command.output ?? "";
      const shown =
        output.length > MAX_NOTE_OUTPUT_CHARS
          ? `[earlier output not shown]\n${output.slice(-MAX_NOTE_OUTPUT_CHARS)}`
          : output;
      return `$ ${command.input}\n[exit code ${command.exitCode ?? "unknown"}]${shown === "" ? "" : `\n${shown}`}`;
    }),
  ].join("\n\n");
}
