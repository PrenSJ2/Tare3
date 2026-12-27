import { MessageId, RunAttemptId, RunId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { assert, it } from "vite-plus/test";

import {
  runsSinceLastToldTurn,
  userShellCommands,
  userShellCommandsNote,
} from "./UserShellCommand.ts";

const at = (minute: number) => DateTime.makeUnsafe(`2026-10-03T10:0${minute}:00.000Z`);

const run = (ordinal: number, extra: Partial<OrchestrationV2Run> = {}) =>
  ({
    id: RunId.make(`run:${ordinal}`),
    ordinal,
    userMessageId: MessageId.make(`message:${ordinal}`),
    activeAttemptId: RunAttemptId.make(`attempt:${ordinal}`),
    status: "completed",
    requestedAt: at(ordinal),
    ...extra,
  }) as OrchestrationV2Run;

const command = (source: OrchestrationV2Run, extra: Partial<OrchestrationV2TurnItem> = {}) =>
  ({
    id: TurnItemId.make(`item:${source.ordinal}`),
    runId: source.id,
    type: "command_execution",
    input: "git status",
    output: "clean",
    exitCode: 0,
    ranBy: "user",
    startedAt: source.requestedAt,
    completedAt: source.requestedAt,
    updatedAt: source.requestedAt,
    ...extra,
  }) as OrchestrationV2TurnItem;

it("tells the agent's next turn what the person ran themselves, once", () => {
  const agentBefore = run(1);
  const ran = run(2);
  const agentAfter = run(3);
  const asking = run(4);
  const pending = (
    runs: ReadonlyArray<OrchestrationV2Run>,
    agentRuns: ReadonlyArray<OrchestrationV2Run>,
  ) =>
    runsSinceLastToldTurn({
      currentRunId: asking.id,
      runs,
      providerTurns: agentRuns.map((source) => ({
        runAttemptId: source.activeAttemptId!,
        status: "completed" as const,
      })),
      attempts: runs.map((source) => ({ id: source.activeAttemptId!, runId: source.id })),
      compactionMessageIds: new Set(),
    });

  // Only the run no agent answered, until a turn requested after it completes.
  assert.deepEqual(pending([agentBefore, ran, asking], [agentBefore]), [ran.id]);
  assert.deepEqual(pending([agentBefore, ran, agentAfter, asking], [agentBefore, agentAfter]), []);
  // Rewinding the command takes it out of what the agent is told.
  assert.deepEqual(
    pending([agentBefore, { ...ran, status: "rolled_back" }, asking], [agentBefore]),
    [],
  );

  // The agent's own command in a run is not the person's.
  const mine = command(ran, { exitCode: 1, output: "x".repeat(5_000) });
  const commands = userShellCommands([command(agentBefore, { ranBy: undefined }), mine]);
  assert.deepEqual(
    commands.map((item) => item.id),
    [mine.id],
  );
  const note = userShellCommandsNote(commands);
  assert.include(note, "$ git status\n[exit code 1]\n[earlier output not shown]\nxxx");
  assert.isBelow(note.length, 4_300);
});
