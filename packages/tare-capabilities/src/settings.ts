/** Claude Code's `<home>/settings.json`, read and rewritten the careful way (`install._load`, `_save`). */
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { decodeUtf8 } from "./frontmatter.ts";
import { isRecord, parseJson } from "./python.ts";

export class SettingsError extends Schema.TaggedError<SettingsError>()("SettingsError", {
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

const isSettingsError = Schema.is(SettingsError);

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/** `datetime.now().strftime("%Y%m%dT%H%M%S%f")`: local time, to the microsecond. */
const backupStamp = (epochMs: number) => {
  const at = DateTime.toParts(
    DateTime.setZone(DateTime.makeUnsafe(epochMs), DateTime.zoneMakeLocal()),
  );
  return (
    `${pad(at.year, 4)}${pad(at.month)}${pad(at.day)}T` +
    `${pad(at.hour)}${pad(at.minute)}${pad(at.second)}${pad(at.millisecond, 3)}000`
  );
};

const serialise = (data: Record<string, unknown>) => `${JSON.stringify(data, null, 2)}\n`;

/** A missing file is no settings yet. One that does not hold a JSON object is an error, never `{}`. */
export const load = Effect.fn("TareCapabilities.loadSettings")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(home, "settings.json");
  const bytes = yield* fs.readFile(file).pipe(
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed(null)
          : Effect.fail(
              new SettingsError({ detail: `settings.json at ${file} could not be read`, cause }),
            ),
    }),
  );
  if (bytes === null) return {};
  const data = parseJson(decodeUtf8(bytes));
  if (data === undefined) {
    return yield* new SettingsError({ detail: `settings.json at ${file} is not valid JSON` });
  }
  if (!isRecord(data)) {
    return yield* new SettingsError({ detail: `settings.json at ${file} is not a JSON object` });
  }
  return data;
});

/**
 * Keeps a dated copy of the file as it was, writes the new one beside it, reads that back, and
 * only then renames it into place. Keys stay in the developer's order, as Claude Code writes them;
 * the Python sorts the whole file.
 */
export const save = Effect.fn("TareCapabilities.saveSettings")(function* (
  home: string,
  data: Record<string, unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(home, "settings.json");
  const failed = (cause: unknown) =>
    new SettingsError({ detail: `settings.json at ${file} could not be written`, cause });
  yield* Effect.gen(function* () {
    yield* fs.makeDirectory(home, { recursive: true });
    if (yield* fs.exists(file)) {
      const stamp = backupStamp(yield* Clock.currentTimeMillis);
      yield* fs.copyFile(file, `${file}.${stamp}.bak`);
    }
    const temp = yield* fs.makeTempFile({
      directory: home,
      prefix: ".settings.json.",
      suffix: ".tmp",
    });
    yield* Effect.gen(function* () {
      yield* fs.writeFileString(temp, serialise(data));
      if (!isRecord(parseJson(yield* fs.readFileString(temp)))) {
        return yield* new SettingsError({
          detail: "refusing to save settings.json: content is not a JSON object",
        });
      }
      yield* fs.rename(temp, file);
    }).pipe(Effect.onError(() => fs.remove(temp).pipe(Effect.ignore)));
  }).pipe(Effect.mapError((cause) => (isSettingsError(cause) ? cause : failed(cause))));
});
