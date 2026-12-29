import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { TareOutsideSession } from "@t3tools/contracts/tare/outsideSessions";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as TareOrchestrator from "../../../tare/TareOrchestrator.ts";
import * as TareOutsideSessions from "../../../tare/TareOutsideSessions.ts";
import * as TareRouter from "../../../tare/TareRouter.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const ROUTE_PROMPT_MAX = 8000;
const NOTE_MAX = 2000;

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    Orchestrator.OrchestratorV2,
    ThreadManagementService.ThreadManagementService,
    TareRouter.TareRouter,
    TareOrchestrator.TareOrchestrator,
    TareOutsideSessions.TareOutsideSessions,
  ],
};

const Place = Schema.Struct({
  project: Schema.String,
  path: Schema.String,
  why: Schema.String,
  projectId: Schema.optionalKey(ProjectId),
});

const RouteTool = Tool.make("tare_route", {
  ...shared,
  description:
    "Decide which project a piece of work belongs to and how it is best done, when the user hands over work without saying where it goes. It starts nothing: act on the answer with `t3_thread_launch` (pass `projectId`, and add `approachLine` to the prompt) or `t3_thread_send`. `new` proposes a folder for a project that does not exist yet, `none` is not work for any project, and `ambiguous` returns `candidates` to ask the user about: never pick one yourself. May take a minute.",
  parameters: Schema.Struct({
    prompt: Schema.String.check(Schema.isMaxLength(ROUTE_PROMPT_MAX)).annotate({
      description: "The work in the user's words. A leading `@name` names the project.",
    }),
    target: Schema.optionalKey(
      Schema.String.annotate({
        description: "The project when the user named one: its name or its folder's path.",
      }),
    ),
  }),
  success: Schema.Struct({
    kind: Schema.Literals(["project", "new", "ambiguous", "none"]),
    project: Schema.optionalKey(Schema.String),
    path: Schema.optionalKey(Schema.String),
    projectId: Schema.optionalKey(ProjectId),
    reason: Schema.String,
    candidates: Schema.optionalKey(Schema.Array(Place)),
    approach: Schema.optionalKey(Schema.String),
    approachLine: Schema.optionalKey(Schema.String),
    knowledge: Schema.optionalKey(
      Schema.Array(Schema.Struct({ name: Schema.String, text: Schema.String })),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const NoteTool = Tool.make("tare_note", {
  ...shared,
  description:
    "Keep a short standing note for the orchestrator's later conversations: a decision the user made about how work is run, something waiting on someone, a thing not to start yet. Not for facts about the code (`tare_propose_memory`) and not for work to do (file an issue).",
  parameters: Schema.Struct({
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(NOTE_MAX)).annotate({
      description: "One or two sentences that still make sense in a month.",
    }),
    project: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "The folder name of the project it is for. Default: the caller's project. `all`: every project.",
      }),
    ),
  }),
  success: Schema.Struct({ project: Schema.String }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const OutsideSessionsTool = Tool.make("tare_outside_sessions", {
  ...shared,
  description:
    "List the Claude Code sessions the user started by hand in a terminal, outside this app: state (`waiting` on the user, `working`, `idle`), folder and last words. Read-only: they are not threads and cannot be messaged or stopped from here.",
  success: Schema.Struct({ sessions: Schema.Array(TareOutsideSession) }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const TareOrchestratorToolkit = Toolkit.make(RouteTool, NoteTool, OutsideSessionsTool);
