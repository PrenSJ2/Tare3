/**
 * Claude Code sessions the developer started by hand in a terminal, as Claude Code itself records
 * them in `<claude home>/sessions/<pid>.json`. Tare3 lists them and cannot type into them.
 */
import * as Schema from "effect/Schema";

/** The most sessions one list carries, and the most characters of what each last said. */
export const TARE_OUTSIDE_SESSIONS_MAX = 50;
export const TARE_OUTSIDE_SESSION_MESSAGE_MAX = 600;

/** `waiting`: it stopped and the next move is the developer's. `idle`: finished, or quiet for a day. */
export const TareOutsideSessionState = Schema.Literals(["waiting", "working", "idle"]);
export type TareOutsideSessionState = typeof TareOutsideSessionState.Type;

export const TareOutsideSession = Schema.Struct({
  /** Claude Code's session id. */
  id: Schema.String,
  state: TareOutsideSessionState,
  /** The name Claude Code shows for it; empty when it has none. */
  name: Schema.String,
  /** The folder it works in, and that folder's name. */
  cwd: Schema.String,
  project: Schema.String,
  /** Unix seconds the state began; null when the record does not say. */
  since: Schema.NullOr(Schema.Number),
  /** The end of what it last said; empty when its transcript cannot be read. */
  lastMessage: Schema.String,
});
export type TareOutsideSession = typeof TareOutsideSession.Type;

export const TareOutsideSessionList = Schema.Struct({
  /** Waiting first, then working, then idle; newest change first inside each. */
  sessions: Schema.Array(TareOutsideSession),
});
export type TareOutsideSessionList = typeof TareOutsideSessionList.Type;

export const TareOutsideSessionsInput = Schema.Struct({});
export type TareOutsideSessionsInput = typeof TareOutsideSessionsInput.Type;
