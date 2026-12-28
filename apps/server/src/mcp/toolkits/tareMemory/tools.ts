import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as TareMemoryRoots from "../../../tare/TareMemoryRoots.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    Orchestrator.OrchestratorV2,
    ThreadManagementService.ThreadManagementService,
    TareLibrary.TareLibrary,
    TareMemory.TareMemory,
    TareMemoryRoots.TareMemoryRoots,
  ],
};

/** Results past this are a later page: a tool result is held to a few kilobytes. */
export const RECALL_PAGE_MAX = 10;
/** No search reaches further down the ranking than this. */
export const RECALL_REACH = 50;

const Name = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
const Terms = Schema.Array(Name).check(Schema.isMaxLength(20));

export const TareRecallInput = Schema.Struct({
  query: Schema.optional(
    Schema.String.check(Schema.isMaxLength(500)).annotate({
      description: "What you want to know, in a few words.",
    }),
  ),
  name: Schema.optional(
    Name.annotate({ description: "Read one finding in full, by the name a search returned." }),
  ),
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: RECALL_PAGE_MAX })).annotate({
      description: "Results per page. Default 5.",
    }),
  ),
  offset: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: RECALL_REACH })).annotate({
      description: "Pass a result's nextOffset for the next page.",
    }),
  ),
});

const TareRecallResult = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      summary: Schema.String,
      scope: Schema.String,
      /** Present when tare was less than sure of it. */
      confidence: Schema.optional(Schema.String),
      supersededBy: Schema.optional(Schema.String),
      anotherProject: Schema.optional(Schema.Literal(true)),
    }),
  ),
  nextOffset: Schema.NullOr(Schema.Number),
  entry: Schema.optional(
    Schema.Struct({
      name: Schema.String,
      scope: Schema.String,
      projects: Schema.Array(Schema.String),
      status: Schema.String,
      supersededBy: Schema.optional(Schema.String),
      body: Schema.String,
      truncated: Schema.Boolean,
      /** Findings it links to or that link to it; read one by `name`. */
      related: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
});

export const TareMemoryPageInput = Schema.Struct({
  page: Schema.optional(
    Name.annotate({
      description:
        "A project or tool from `pages`, or `everywhere`. Defaults to this thread's project.",
    }),
  ),
});

const TareMemoryPageResult = Schema.Struct({
  /** The page as markdown; absent when none was asked for and this thread's project has none. */
  text: Schema.optional(Schema.String),
  pages: Schema.Array(
    Schema.Struct({ page: Schema.String, kind: Schema.String, findings: Schema.Number }),
  ),
});

export const TareProposeMemoryInput = Schema.Struct({
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(4000)).annotate({
    description:
      "The claim or the standing choice, in one or two sentences that stand alone. With `contests`, what you saw instead. With `supersedes`, the name of the saved entry that replaces it.",
  }),
  evidence: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)).annotate({
    description:
      "The exact words it rests on, quoted from the user or from tool output. Not a paraphrase: numbers and file names in `text` that the quote lacks are flagged to the developer.",
  }),
  when: Schema.optional(
    Terms.annotate({
      description:
        "Makes it a preference: words a later prompt would contain when the choice applies, such as `migration` or `go service`.",
    }),
  ),
  scope: Schema.optional(
    Schema.Literals(["project", "tool", "universal"]).annotate({
      description: "Where it holds. Default project.",
    }),
  ),
  project: Schema.optional(
    Name.annotate({ description: "The project it is about. Defaults to this thread's project." }),
  ),
  tools: Schema.optional(Terms.annotate({ description: "For scope tool: the tools it is about." })),
  why: Schema.optional(Schema.String.check(Schema.isMaxLength(1000))),
  how: Schema.optional(
    Schema.String.check(Schema.isMaxLength(1000)).annotate({ description: "How to apply it." }),
  ),
  contests: Schema.optional(
    Name.annotate({
      description: "The name of a saved finding or preference you were given that proved wrong.",
    }),
  ),
  supersedes: Schema.optional(
    Name.annotate({ description: "The name of a saved entry that a newer saved entry replaces." }),
  ),
});

const TareProposeMemoryResult = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  message: Schema.String,
  /** A saved entry, a waiting proposal or an earlier rejection that says the same. */
  looksLike: Schema.optional(Schema.String),
  /** Parts of the claim the evidence does not show. */
  unsupported: Schema.optional(Schema.Array(Schema.String)),
});

export const TareMemoryToolkit = Toolkit.make(
  Tool.make("tare_recall", {
    ...shared,
    description:
      "Search the findings this developer has kept from earlier conversations: how their code, tools and services were found to behave. Check here before investigating something that may already be settled. Results are claims, best match first; one from another project is marked, and a superseded one names what replaced it. Pass `name` instead of `query` to read one in full. Preferences are not searched: the ones that apply arrive with the prompt.",
    parameters: TareRecallInput,
    success: TareRecallResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true),
  Tool.make("tare_memory_page", {
    ...shared,
    description:
      "Read everything this developer has kept about one project or one tool as a single page, each line ending with the finding it states in brackets. Use it to get the lay of a project before starting; use `tare_recall` to answer one question or read a finding in full. `pages` lists the pages there are.",
    parameters: TareMemoryPageInput,
    success: TareMemoryPageResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true),
  Tool.make("tare_propose_memory", {
    ...shared,
    description:
      "Propose something worth knowing in every later conversation: a finding (how something was found to behave) or, with `when`, a preference (a standing choice the user stated). It is not remembered at once and you cannot keep it yourself: tare saves it once three separate conversations have proposed the same thing, so propose it once and carry on. Propose only what the user said or what you verified, with the words it rests on; not guesses, and not things true only for this task. If a saved finding or preference you were given turned out wrong, pass `contests`; the developer decides that one.",
    parameters: TareProposeMemoryInput,
    success: TareProposeMemoryResult,
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
);
