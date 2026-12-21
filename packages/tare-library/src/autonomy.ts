/**
 * tare's autonomy dial, in the file the Python's hooks read (`swarm.autonomy`, under
 * `<claude home>/swarm/autonomy.json`). Tare3 is one of tare's UIs: its Claude conversations start
 * with `TARE_PANEL_SESSION` set, so their `SessionStart` hook puts them on the panel, and the
 * panel's level is the one the `Stop` hook honours for them.
 */
import type { TareAutonomyLevel, TareAutonomySource } from "@t3tools/contracts";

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

/** `autonomy._panel`. */
export function dialLevel(state: AutonomyState): TareAutonomyLevel {
  return isLevel(state.panel_level) ? state.panel_level : "normal";
}

/**
 * `autonomy.level_for`, and where the level came from: one set for the session itself (`/autonomy`
 * typed in it), the panel's dial because the session is on the panel, or neither.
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
    return { level: dialLevel(state), from: "dial" };
  }
  return { level: "normal", from: "none" };
}

/**
 * `autonomy.set_panel_level`, then `join_panel` for each session: the console joins the sessions
 * it holds when the dial turns, since one that started before the dial existed never announced
 * itself. Every other key is kept as read.
 */
export function withDialLevel(
  state: AutonomyState,
  level: TareAutonomyLevel,
  join: ReadonlyArray<string>,
  nowSeconds: number,
): AutonomyState {
  const held: Record<string, unknown> = { ...record(state.panel_sessions) };
  for (const sessionId of join) {
    if (sessionId !== "") held[sessionId] = nowSeconds;
  }
  const stamp = (id: string) => {
    const at = held[id];
    return typeof at === "number" ? at : 0;
  };
  const kept = Object.keys(held)
    .toSorted((left, right) => stamp(left) - stamp(right))
    .slice(-PANEL_SESSIONS_KEPT);
  return {
    ...state,
    panel_level: level,
    panel_sessions: Object.fromEntries(kept.map((id) => [id, held[id]])),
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
