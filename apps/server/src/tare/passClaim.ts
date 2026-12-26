/**
 * A background pass's claim on the tare home. Several Tare3 servers can share one home (the
 * desktop app beside a dev server) and would all find the same pass due at the same moment, so
 * a pass first creates a file under `swarm/` that names this process.
 */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";

/** Whether the server that wrote a claim is still there to finish its pass. */
const processAlive = (pid: number) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Predicate.isObject(error) && error.code === "EPERM";
  }
};

export const make = Effect.fn("TarePassClaim.make")(function* (options: {
  readonly file: string;
  /** Longer than any pass: a claim this old was left by a server that died and whose pid was reused. */
  readonly staleMs: number;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { file } = options;
  const write = fs.writeFileString(file, `${process.pid}\n`, { flag: "wx" }).pipe(
    Effect.as(true),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "AlreadyExists" ? Effect.succeed(false) : Effect.fail(error),
    }),
  );
  return {
    /** False while another server's pass holds the claim, or when it cannot be written. */
    take: Effect.gen(function* () {
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      if (yield* write) return true;
      const holder = Number((yield* fs.readFileString(file)).trim());
      const writtenAtMs = Option.match((yield* fs.stat(file)).mtime, {
        onNone: () => 0,
        onSome: (at) => at.getTime(),
      });
      const ageMs = (yield* Clock.currentTimeMillis) - writtenAtMs;
      if (processAlive(holder) && ageMs < options.staleMs) return false;
      yield* fs.remove(file, { force: true });
      return yield* write;
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("tare could not claim its pass", { file, error }).pipe(Effect.as(false)),
      ),
    ),
    release: fs.remove(file, { force: true }).pipe(Effect.ignore),
  };
});
