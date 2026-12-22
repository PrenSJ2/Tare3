import * as Schema from "effect/Schema";

import { NonNegativeInt, PositiveInt, ThreadId } from "../baseSchemas.ts";
import { TareAutonomyLevel } from "../tareLibrary.ts";

/**
 * What tare's supervisor decided when a conversation stopped (`supervisor.jsonl`): let it stop,
 * sent it back to work, handed it back to the developer, or let it wait on something running.
 */
export const TareAutonomyDecisionEvent = Schema.Literals([
  "stop",
  "reprompt",
  "handback",
  "waiting",
]);
export type TareAutonomyDecisionEvent = typeof TareAutonomyDecisionEvent.Type;

export const TareAutonomyDecision = Schema.Struct({
  /** When it was decided, as the log stamps it (UTC, to the second). */
  at: Schema.String,
  event: TareAutonomyDecisionEvent,
  why: Schema.String,
  /** What the conversation was told, when it was sent back. */
  message: Schema.String,
  /** Which stop in a row this was, counted from one. */
  round: Schema.NullOr(PositiveInt),
  level: Schema.NullOr(TareAutonomyLevel),
});
export type TareAutonomyDecision = typeof TareAutonomyDecision.Type;

export const TARE_AUTONOMY_DECISIONS_MAX = 50;

export const TareAutonomyDecisionsInput = Schema.Struct({
  threadId: ThreadId,
  limit: Schema.optional(
    PositiveInt.check(Schema.isLessThanOrEqualTo(TARE_AUTONOMY_DECISIONS_MAX)),
  ),
});
export type TareAutonomyDecisionsInput = typeof TareAutonomyDecisionsInput.Type;

export const TareAutonomyDecisions = Schema.Struct({
  /** Times in a row the conversation has been carried on since the developer last typed. */
  carriedOn: NonNegativeInt,
  /** Times in a row after which it is handed back whatever the supervisor says. */
  limit: PositiveInt,
  /** Newest first. */
  decisions: Schema.Array(TareAutonomyDecision),
});
export type TareAutonomyDecisions = typeof TareAutonomyDecisions.Type;
