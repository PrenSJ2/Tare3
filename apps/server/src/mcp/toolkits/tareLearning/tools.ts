import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { TareLearningStatus } from "@t3tools/contracts/tare/learning";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as TareLearner from "../../../tare/TareLearner.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    TareLearner.TareLearner,
  ],
};

const LearningStatusTool = Tool.make("tare_learning_status", {
  ...shared,
  description:
    "Read what tare's learner did on its last pass over past Claude Code conversations (memories written, findings proposed, skills drafted, errors), whether a pass is running, when the next is due, and how many lessons and skill drafts wait for the user to decide. Read-only.",
  success: Schema.Struct({
    ...TareLearningStatus.fields,
    waiting: Schema.Struct({ lessons: Schema.Number, skillDrafts: Schema.Number }),
  }),
}).annotate(Tool.Readonly, true);

const LearnNowTool = Tool.make("tare_learn_now", {
  ...shared,
  description:
    "Start a tare learn pass now instead of waiting for the next scheduled one, only when the user asks. It runs in the background for minutes and spends model calls; this returns at once, so read `tare_learning_status` later for the result. Refused while a pass is running. Live full-access or default caller thread only.",
  success: TareLearningStatus,
}).annotate(Tool.Destructive, false);

export const TareLearningToolkit = Toolkit.make(LearningStatusTool, LearnNowTool);
