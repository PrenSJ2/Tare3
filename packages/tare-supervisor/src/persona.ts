/**
 * The profile the supervisor acts as (`swarm.persona`): a markdown file per repository that the
 * developer can read and edit. Only found and read here; the Python builds it.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** `persona._slug` of a path already resolved: `/Users/me/code/app` is `Users-me-code-app`. */
export const slug = (resolvedRepo: string) =>
  resolvedRepo
    .replace(/^\/+|\/+$/g, "")
    .replaceAll("/", "-")
    .replaceAll(".", "-");

/** `persona.load`: the profile's text, or empty when none has been built. */
export const load = Effect.fn("TareSupervisor.loadPersona")(function* (
  claudeHome: string,
  repo: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // The Python resolves symlinks first (`/tmp` is `/private/tmp` on macOS), so the names agree.
  const resolved = yield* fs.realPath(repo).pipe(Effect.orElseSucceed(() => path.resolve(repo)));
  return yield* fs
    .readFileString(path.join(claudeHome, "swarm", "personas", `${slug(resolved)}.md`))
    .pipe(Effect.orElseSucceed(() => ""));
});
