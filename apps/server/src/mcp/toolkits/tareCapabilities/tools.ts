import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  TARE_CAPABILITY_ACTIVATE_TOOL,
  TARE_CAPABILITY_LOOKUP_TOOL,
} from "@t3tools/contracts/tare/capabilities";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as TareCapabilities from "../../../tare/TareCapabilities.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ProjectService.ProjectService,
  TareCapabilities.TareCapabilities,
];

const LookupTool = Tool.make(TARE_CAPABILITY_LOOKUP_TOOL, {
  description: `Find a skill or subagent by what you need done. It searches every one installed, including shelved ones that are not listed in your context. Use it before you conclude that no skill or subagent exists for a task. A match with state "vaulted" is shelved: bring it back with ${TARE_CAPABILITY_ACTIVATE_TOOL}. One with state "plugin-disabled" belongs to a plugin that is switched off, which only the user switches back on: tell them which skill and plugin it is.`,
  parameters: Schema.Struct({
    query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)).annotate({
      description: "The need in plain words, e.g. 'review a database migration'.",
    }),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))),
  }),
  success: Schema.Struct({
    matches: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        kind: Schema.String,
        state: Schema.String,
        purpose: Schema.String,
        whenToUse: Schema.String,
        invocations: Schema.Number,
        related: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
    message: Schema.optional(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Find a skill or subagent")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const ActivateTool = Tool.make(TARE_CAPABILITY_ACTIVATE_TOOL, {
  description: `Bring back a shelved skill or subagent (state "vaulted") so it can be used. Pass an id from ${TARE_CAPABILITY_LOOKUP_TOOL}. It does not switch a plugin on.`,
  parameters: Schema.Struct({
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300)).annotate({
      description: "The match's id, or its name when only one capability has it.",
    }),
  }),
  success: Schema.Struct({
    id: Schema.String,
    changed: Schema.Boolean,
    path: Schema.optional(Schema.String),
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Restore a shelved skill or subagent")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

export const TareCapabilitiesToolkit = Toolkit.make(LookupTool, ActivateTool);
