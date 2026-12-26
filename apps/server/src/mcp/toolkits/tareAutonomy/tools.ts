import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  TARE_AUTONOMY_DECISIONS_MAX,
  TareAutonomyDecisionEvent,
} from "@t3tools/contracts/tare/supervisor";
import { TareAutonomyLevel } from "@t3tools/contracts/tareLibrary";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as TareAutonomy from "../../../tare/TareAutonomy.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    TareAutonomy.TareAutonomy,
  ],
};

const TareAutonomyStatusTool = Tool.make("tare_autonomy_status", {
  ...shared,
  description:
    "Read tare's autonomy for the calling thread: the level it is carried on at when it stops (`normal` stops, `medium` is reviewed and sent back to work, `high` carries on as the developer), how many times in a row it has been carried on, and why the supervisor decided as it did at the last stops.",
  parameters: Schema.Struct({
    decisions: Schema.optionalKey(
      Schema.Int.check(
        Schema.isBetween({ minimum: 1, maximum: TARE_AUTONOMY_DECISIONS_MAX }),
      ).annotate({ description: "How many of the last decisions to return. Default 5." }),
    ),
  }),
  success: Schema.Struct({
    level: TareAutonomyLevel,
    carriedOn: Schema.Number,
    limit: Schema.Number,
    decisions: Schema.Array(
      Schema.Struct({
        at: Schema.String,
        event: TareAutonomyDecisionEvent,
        why: Schema.String,
      }),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TareAutonomySetTool = Tool.make("tare_autonomy_set", {
  ...shared,
  description:
    "Lower tare's autonomy for the calling thread's project, when the user asks not to be carried on or the work has to wait for them. `normal` turns it off. It cannot be raised here: only the developer raises it, in the app.",
  parameters: Schema.Struct({ level: TareAutonomyLevel }),
  success: Schema.Struct({ level: TareAutonomyLevel }),
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const TareAutonomyToolkit = Toolkit.make(TareAutonomyStatusTool, TareAutonomySetTool);
