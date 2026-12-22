import * as Schema from "effect/Schema";

/** The MCP tools an agent finds and restores a capability with; tare's notice to agents names them. */
export const TARE_CAPABILITY_LOOKUP_TOOL = "tare_capability_lookup";
export const TARE_CAPABILITY_ACTIVATE_TOOL = "tare_capability_activate";

/** What a person or an agent is looking for, in their own words. */
export const TareCapabilityLookupInput = Schema.Struct({
  query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
});
export type TareCapabilityLookupInput = typeof TareCapabilityLookupInput.Type;

export const TareCapabilityMatch = Schema.Struct({
  /** The id in tare's graph, e.g. `skill:name` or `skill:plugin@market:path`. */
  id: Schema.String,
  name: Schema.String,
  kind: Schema.String,
  /** `live`, `vaulted` (shelved) or `plugin-disabled`. A search never leaves shelved ones out. */
  state: Schema.String,
  purpose: Schema.String,
  whenToUse: Schema.String,
  invocations: Schema.Number,
  score: Schema.Number,
  /** How it relates to others, each as `<source> --(<type>)--> <target>`. */
  chains: Schema.Array(Schema.String),
});
export type TareCapabilityMatch = typeof TareCapabilityMatch.Type;

export const TareCapabilityLookupResult = Schema.Struct({
  matches: Schema.Array(TareCapabilityMatch),
});
export type TareCapabilityLookupResult = typeof TareCapabilityLookupResult.Type;

/** A skill, agent or plugin by graph id or by name. */
export const TareCapabilityRef = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300)),
});
export type TareCapabilityRef = typeof TareCapabilityRef.Type;

export const TareCapabilityChange = Schema.Struct({
  id: Schema.String,
  /** False when it was already in the state asked for. */
  changed: Schema.Boolean,
  message: Schema.String,
  /** Skills a re-enabled plugin serves again, which had been linked into `skills/` meanwhile. */
  unpromoted: Schema.Array(Schema.String),
  /** A restored skill's or agent's file. */
  path: Schema.NullOr(Schema.String),
});
export type TareCapabilityChange = typeof TareCapabilityChange.Type;

/** Why an unused capability is left where it is. */
export const TareShelveSkipReason = Schema.Literals(["pinned", "protected", "already-vaulted"]);
export type TareShelveSkipReason = typeof TareShelveSkipReason.Type;

export const TareShelvePlanItem = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["skill", "agent"]),
  name: Schema.String,
  /** What its name and description cost on every turn while it is loaded. */
  estTokens: Schema.Number,
  status: Schema.Literals(["would-shelve", "skipped", "shelved", "failed"]),
  /** Null for one that may be shelved, and for one the developer did not pick. */
  reason: Schema.NullOr(TareShelveSkipReason),
  /** The used capability that names this one, when `reason` is `protected`. */
  protectedBy: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});
export type TareShelvePlanItem = typeof TareShelvePlanItem.Type;

export const TareShelvePlan = Schema.Struct({
  items: Schema.Array(TareShelvePlanItem),
  /** False when tare has seen nothing used yet; shelving is refused until it has. */
  usageEvidence: Schema.Boolean,
});
export type TareShelvePlan = typeof TareShelvePlan.Type;

export const TareShelvePlanInput = Schema.Struct({});
export type TareShelvePlanInput = typeof TareShelvePlanInput.Type;

/** The ids the developer saw listed and left ticked. Nothing else is shelved. */
export const TareShelvePlanApplyInput = Schema.Struct({
  ids: Schema.Array(Schema.String.check(Schema.isMaxLength(600))).check(Schema.isMaxLength(5000)),
});
export type TareShelvePlanApplyInput = typeof TareShelvePlanApplyInput.Type;
