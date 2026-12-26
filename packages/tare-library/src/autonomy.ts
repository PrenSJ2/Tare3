/**
 * tare's autonomy dial, in the file the Python's hooks read (`swarm.autonomy`, under
 * `<claude home>/swarm/autonomy.json`). A Tare3 conversation starts with `TARE_PANEL_SESSION` and
 * `TARE_PANEL_SCOPE` set, so its `SessionStart` hook puts it on the panel under its project, and
 * that project's level is the one the `Stop` hook honours for it.
 */
import type { TareAutonomyLevel, TareAutonomySource } from "@t3tools/contracts/tareLibrary";

export const AUTONOMY_LEVELS: ReadonlyArray<TareAutonomyLevel> = ["normal", "medium", "high"];

/** `autonomy.PANEL_SESSIONS_KEPT`: sessions that ended are never told to leave; the oldest fall off. */
const PANEL_SESSIONS_KEPT = 200;

export type AutonomyState = Record<string, unknown>;

const isLevel = (value: unknown): value is TareAutonomyLevel =>
  typeof value === "string" && (AUTONOMY_LEVELS as ReadonlyArray<string>).includes(value);

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** `autonomy._read_state`: a missing or torn file reads as nothing armed. */
export function parseAutonomyState(text: string | null): AutonomyState {
  if (text === null) return {};
  try {
    return record(JSON.parse(text));
  } catch {
    return {};
  }
}

/**
 * What a dial nobody has turned reads as. Not the Python's, which reads `normal`: the developer
 * wants conversations carried on unless they turn one down, and a level they set is always stored.
 */
export const UNSET_DIAL_LEVEL: TareAutonomyLevel = "high";

/** A level nobody wrote is the default; one written that is no level stays the Python's `normal`. */
const dialOr = (stored: unknown): TareAutonomyLevel =>
  stored === undefined ? UNSET_DIAL_LEVEL : isLevel(stored) ? stored : "normal";

/** `autonomy._panel`: the dial sessions with no scope follow, and tare's own console. */
export function dialLevel(state: AutonomyState): TareAutonomyLevel {
  return dialOr(state.panel_level);
}

/**
 * `autonomy._panel_for`, and which of the two dials it read. A scoped read does NOT fall back to
 * `panel_level`: that key is written alongside every scoped level (see `withDialLevel`), so
 * falling back to it would hand whichever project was turned up last to every project nobody has
 * touched, which is the thing scoping exists to stop.
 */
export function scopedDialLevel(
  state: AutonomyState,
  scope: string | null,
): { readonly level: TareAutonomyLevel; readonly from: "project" | "dial" } {
  if (scope === null || scope === "") return { level: dialLevel(state), from: "dial" };
  const scoped = record(state.panel_levels)[scope];
  return { level: dialOr(scoped), from: "project" };
}

/**
 * `autonomy.level_for`, and where the level came from: one set for the session itself (`/autonomy`
 * typed in it), its project's dial, the dial every unscoped panel session follows, or neither.
 */
export function sessionAutonomy(
  state: AutonomyState,
  sessionId: string,
): { readonly level: TareAutonomyLevel; readonly from: TareAutonomySource } {
  const own = record(state.levels)[sessionId];
  // The Python takes any truthy value as the session's own level.
  if (typeof own === "string" && own !== "") {
    return { level: isLevel(own) ? own : "normal", from: "own" };
  }
  if (sessionId !== "" && sessionId in record(state.panel_sessions)) {
    // A session reaches a project's level only through its own `panel_scopes` entry, which only
    // `SessionStart` writes: a `claude` opened in that project by hand is not on the panel at all.
    const scope = record(state.panel_scopes)[sessionId];
    return scopedDialLevel(state, typeof scope === "string" ? scope : null);
  }
  return { level: "normal", from: "none" };
}

/**
 * `autonomy.set_panel_level` with a scope, then `join_panel` for each session: the console joins
 * the sessions it holds when the dial turns, since one that started before the dial existed never
 * announced itself. Every other key is kept as read.
 */
export function withDialLevel(
  state: AutonomyState,
  input: {
    readonly level: TareAutonomyLevel;
    /** Sessions to put on the panel under `scope`, as the console's `set_autonomy` does. */
    readonly join: ReadonlyArray<string>;
    /** The project the level is for; null turns the dial every unscoped session follows. */
    readonly scope: string | null;
    readonly nowSeconds: number;
  },
): AutonomyState {
  const held: Record<string, unknown> = { ...record(state.panel_sessions) };
  const scopes: Record<string, unknown> = { ...record(state.panel_scopes) };
  for (const sessionId of input.join) {
    if (sessionId === "") continue;
    held[sessionId] = input.nowSeconds;
    if (input.scope === null) delete scopes[sessionId];
    else scopes[sessionId] = input.scope;
  }
  const stamp = (id: string) => {
    const at = held[id];
    return typeof at === "number" ? at : 0;
  };
  const kept = Object.keys(held)
    .toSorted((left, right) => stamp(left) - stamp(right))
    .slice(-PANEL_SESSIONS_KEPT);
  // `panel_scopes` is trimmed with `panel_sessions`, and only written once something is scoped, so
  // an unscoped dial leaves the file shaped as the Python wrote it.
  const trimmed = Object.fromEntries(
    kept.flatMap((id) => (typeof scopes[id] === "string" ? [[id, scopes[id]] as const] : [])),
  );
  return {
    ...state,
    // Both keys on purpose. A tare that predates `panel_levels` reads only `panel_level`, so a
    // scoped-only write would move the control while the `Stop` hook kept honouring the old level.
    // Once both halves are installed the scoped value wins and this one only reaches sessions that
    // have no scope at all.
    panel_level: input.level,
    ...(input.scope === null
      ? {}
      : { panel_levels: { ...record(state.panel_levels), [input.scope]: input.level } }),
    panel_sessions: Object.fromEntries(kept.map((id) => [id, held[id]])),
    ...(Object.keys(trimmed).length === 0 && !("panel_scopes" in state)
      ? {}
      : { panel_scopes: trimmed }),
  };
}

/**
 * Drops the own level (`/autonomy` typed in it) of each of `sessions` where it is above `level`,
 * as `autonomy.clear` does: it wins over the dial, so the session would carry on as far as before.
 * Set to `level` instead it would be pinned there, out of the dial's reach. Never raises one.
 */
export function withOwnLevelsLowered(
  state: AutonomyState,
  sessions: ReadonlyArray<string>,
  level: TareAutonomyLevel,
): AutonomyState {
  const levels = record(state.levels);
  const lowered = sessions.filter((sessionId) => {
    const own = levels[sessionId];
    return isLevel(own) && AUTONOMY_LEVELS.indexOf(own) > AUTONOMY_LEVELS.indexOf(level);
  });
  return lowered.length === 0
    ? state
    : {
        ...state,
        levels: Object.fromEntries(Object.entries(levels).filter(([id]) => !lowered.includes(id))),
      };
}

/** `autonomy._write_state` writes `json.dumps(state, indent=1)`. */
export const renderAutonomyState = (state: AutonomyState) => JSON.stringify(state, null, 1);

/** The `Stop` hook is what honours a level; without it registered a level changes nothing. */
export function settingsRegisterAutonomyHook(settingsText: string | null): boolean {
  const settings = parseAutonomyState(settingsText);
  const stops = record(settings.hooks).Stop;
  if (!Array.isArray(stops)) return false;
  return stops.some((matcher) => {
    const hooks = record(matcher).hooks;
    return (
      Array.isArray(hooks) &&
      hooks.some((hook) => {
        const command = record(hook).command;
        return typeof command === "string" && command.includes("swarm-autonomy");
      })
    );
  });
}
