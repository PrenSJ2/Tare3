/**
 * Which of tare's jobs Tare3 does itself, and when it leaves one to the Python hooks in
 * `<home>/settings.json`. Those hooks only run in Claude processes, so a native job stands down
 * for a Claude conversation while its hook is still registered; every other provider has no hook
 * to defer to.
 */
import * as NodeOS from "node:os";

import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { settingsRegisterAutonomyHook } from "@t3tools/tare-library/autonomy";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";

export type TareArea = "injection" | "supervisor";

/** The unit that makes an area native flips its line. */
const nativeAreas: Record<TareArea, boolean> = {
  injection: true,
  supervisor: true,
};

export type TarePythonHook = "swarm-autonomy" | "prompt-hook" | "hookline" | "guard-hook";

/** The hooks that read `SWARM_SUPERVISOR` and do nothing when it is set; the others still run. */
const SILENCED_BY_STAND_DOWN: ReadonlySet<TarePythonHook> = new Set([
  "swarm-autonomy",
  "prompt-hook",
]);

const TARE_HOOKS = [
  ["UserPromptSubmit", "prompt-hook"],
  ["SessionStart", "hookline"],
  ["PreToolUse", "guard-hook"],
] as const;

/** The one driver whose processes run the hooks in `settings.json`. */
export const CLAUDE_DRIVER: string = ProviderDriverKind.make("claudeAgent");

const parseSettings = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** `install._group_command`: one command hook, exactly `<path>/tare <argument>`. */
function isTareHook(group: unknown, argument: string) {
  if (!Predicate.isObject(group) || !Array.isArray(group.hooks) || group.hooks.length !== 1) {
    return false;
  }
  const hook: unknown = group.hooks[0];
  if (!Predicate.isObject(hook) || hook.type !== "command" || typeof hook.command !== "string") {
    return false;
  }
  const parts = hook.command.trim().split(/\s+/);
  return parts.length === 2 && parts[0]?.split("/").at(-1) === "tare" && parts[1] === argument;
}

/** The Python hooks a `settings.json` registers. */
function registeredPythonHooks(settingsText: string | null): ReadonlySet<TarePythonHook> {
  const registered = new Set<TarePythonHook>();
  if (settingsRegisterAutonomyHook(settingsText)) registered.add("swarm-autonomy");
  const settings = parseSettings(settingsText);
  const hooks = Predicate.isObject(settings) ? settings.hooks : null;
  if (!Predicate.isObject(hooks)) return registered;
  for (const [event, argument] of TARE_HOOKS) {
    const groups = hooks[event];
    if (Array.isArray(groups) && groups.some((group) => isTareHook(group, argument))) {
      registered.add(argument);
    }
  }
  return registered;
}

export class TareEngine extends Context.Service<
  TareEngine,
  {
    /** Whether Tare3 does a job in a conversation on `driver`, or leaves it to the Python. */
    readonly runs: (job: {
      /** Null for a job that has been native since it was written. */
      readonly area: TareArea | null;
      /** The Python hook doing the same job, when one does. */
      readonly replaces: TarePythonHook | null;
      readonly driver: string;
    }) => Effect.Effect<boolean>;
    /** Whether a job could run at all: its area is native and the Python is not forced. */
    readonly isNative: (area: TareArea | null) => boolean;
    /** Set on Claude processes once both areas are native, so the Python hooks there do nothing. */
    readonly standDownEnvironment: () => Readonly<Record<string, string>>;
  }
>()("t3/tare/TareEngine") {}

export const make = Effect.fn("TareEngine.make")(function* (options: {
  readonly claudeHome: string;
  readonly nativeAreas?: Record<TareArea, boolean>;
  /** `TARE3_PYTHON_HOOKS=1`: every job stays with the Python. */
  readonly pythonHooksForced: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const areas = options.nativeAreas ?? nativeAreas;
  const settingsPath = path.join(options.claudeHome, "settings.json");
  const allNative = !options.pythonHooksForced && areas.injection && areas.supervisor;
  const cache = yield* Ref.make<{
    readonly modifiedAt: number | null;
    readonly hooks: ReadonlySet<TarePythonHook>;
  } | null>(null);

  const pythonHooks = Effect.gen(function* () {
    const modifiedAt = yield* fs.stat(settingsPath).pipe(
      Effect.map((info) => Option.getOrNull(Option.map(info.mtime, (at) => at.getTime()))),
      Effect.orElseSucceed(() => null),
    );
    const cached = yield* Ref.get(cache);
    if (cached !== null && cached.modifiedAt === modifiedAt) return cached.hooks;
    const text =
      modifiedAt === null
        ? null
        : yield* fs.readFileString(settingsPath).pipe(Effect.orElseSucceed(() => null));
    const hooks = registeredPythonHooks(text);
    yield* Ref.set(cache, { modifiedAt, hooks });
    return hooks;
  });

  const isNative = (area: TareArea | null) =>
    !options.pythonHooksForced && (area === null || areas[area]);

  const runs: TareEngine["Service"]["runs"] = Effect.fn("TareEngine.runs")(function* (job) {
    if (!isNative(job.area)) return false;
    if (job.replaces === null || job.driver !== CLAUDE_DRIVER) return true;
    if (allNative && SILENCED_BY_STAND_DOWN.has(job.replaces)) return true;
    return !(yield* pythonHooks).has(job.replaces);
  });

  return TareEngine.of({
    runs,
    isNative,
    standDownEnvironment: () => (allNative ? { SWARM_SUPERVISOR: "1" } : {}),
  });
});

/** Where tare's files live, as the Python tare looks: `TARE_HOME`, else `~/.claude`. */
export const tareHome = Effect.gen(function* () {
  const path = yield* Path.Path;
  const override = yield* Config.option(Config.NonEmptyString("TARE_HOME"));
  return Option.getOrElse(
    Option.filter(override, (value) => value.trim() !== ""),
    () => path.join(NodeOS.homedir(), ".claude"),
  );
});

/** `TARE3_PYTHON_HOOKS=1`: every job stays with the Python. */
export const pythonHooksForced = Config.option(Config.String("TARE3_PYTHON_HOOKS")).pipe(
  Effect.map(Option.exists((value) => value.trim() === "1")),
);

export const layer = Layer.effect(
  TareEngine,
  Effect.gen(function* () {
    return yield* make({
      claudeHome: yield* tareHome,
      pythonHooksForced: yield* pythonHooksForced,
    });
  }),
);
