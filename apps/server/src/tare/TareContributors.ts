/**
 * The jobs tare does inside a conversation, one file each under `contributors/`. `TareThreads`
 * asks every contributor at two moments: before a message goes to the agent (`turnContext`) and,
 * on Claude, before a tool runs (`preToolUse`).
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as AttentionNotice from "./contributors/attentionNotice.ts";
import * as AutonomyGuard from "./contributors/autonomyGuard.ts";
import * as CapabilityNotice from "./contributors/capabilityNotice.ts";
import * as MemoryContext from "./contributors/memoryContext.ts";
import * as MemoryGuard from "./contributors/memoryGuard.ts";
import * as OrchestratorBrief from "./contributors/orchestratorBrief.ts";
import type { TareArea, TarePythonHook } from "./TareEngine.ts";

/** What tare reads of a conversation. */
export interface TareThread {
  readonly id?: string | undefined;
  readonly tags?: ReadonlyArray<string> | undefined;
  /** The project the conversation belongs to; it scopes the autonomy dial the conversation follows. */
  readonly projectId?: string | undefined;
  readonly lineage?:
    | {
        readonly parentThreadId?: string | null | undefined;
        readonly relationshipToParent: "fork" | "subagent" | null;
        readonly workflowStep?: boolean | undefined;
      }
    | undefined;
  readonly delegatedFrom?: unknown;
}

export interface TareTurnContextInput {
  readonly thread: TareThread;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly driver: string;
  /** Null on a steer of a conversation that works in its project's own folder. */
  readonly cwd: string | null;
  /** The message as the developer wrote it. */
  readonly prompt: string;
  /** The Claude session id on a Claude conversation, else `t3:<threadId>`. */
  readonly sessionId: string;
}

/** Sent ahead of the message as `<external_KEY>`; `key` takes letters, digits, `_`, `.` and `-`. */
export interface TareContextEntry {
  readonly key: string;
  readonly text: string;
}

export interface TarePreToolUseInput {
  readonly thread: TareThread;
  readonly threadId: string;
  readonly tool: string;
  readonly input: unknown;
  readonly cwd: string | null;
}

export interface TareToolDenial {
  /** Shown to the agent as the reason the call was refused. */
  readonly deny: string;
}

/** A contributor that could not answer; `TareThreads` logs it and carries on without it. */
export class TareContributorError extends Schema.TaggedError<TareContributorError>()(
  "TareContributorError",
  { contributor: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `tare's ${this.contributor} could not answer.`;
  }
}

export interface TareContributor {
  readonly name: string;
  /** The area that has to be native before this runs; null when it never was Python's. */
  readonly area: TareArea | null;
  /** The Python hook doing this job; while it is registered a Claude conversation keeps it. */
  readonly replaces: TarePythonHook | null;
  /** Read at call time: a process's hooks are fixed when it opens, its state is not. */
  readonly turnContext?: (
    input: TareTurnContextInput,
  ) => Effect.Effect<ReadonlyArray<TareContextEntry>, TareContributorError>;
  readonly preToolUse?: (
    input: TarePreToolUseInput,
  ) => Effect.Effect<TareToolDenial | null, TareContributorError>;
}

export class TareContributors extends Context.Service<
  TareContributors,
  ReadonlyArray<TareContributor>
>()("t3/tare/TareContributors") {}

export const layer = Layer.effect(
  TareContributors,
  Effect.all([
    MemoryContext.make,
    AttentionNotice.make,
    CapabilityNotice.make,
    OrchestratorBrief.make,
    MemoryGuard.make,
    AutonomyGuard.make,
  ]),
);
