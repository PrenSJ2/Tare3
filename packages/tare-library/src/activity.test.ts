import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as Activity from "./activity.ts";
import * as Format from "./format.ts";
import { run } from "./testing.ts";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const MINUTE = 60_000;
const line = (agoMs: number, names: ReadonlyArray<string>) =>
  `${JSON.stringify({ at: Format.utcIsoSeconds(NOW - agoMs), session_id: "s", names })}\n`;

describe("tare's memory activity", () => {
  it.effect("reports the last read and write inside the window, by the list's name", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const journal = path.join(yield* fs.makeTempDirectoryScoped(), "injections.jsonl");
        yield* fs.writeFileString(
          journal,
          [
            line(30 * 60 * MINUTE, ["old-read"]),
            line(40 * MINUTE, ["Front Name", "gone"]),
            "not json\n",
            line(3 * MINUTE, ["Front Name"]),
          ].join(""),
        );
        const activity = yield* Activity.read({
          journal,
          nowMs: NOW,
          entries: [
            {
              stem: "file-name",
              name: "Front Name",
              mtimeMs: NOW - 48 * 60 * MINUTE,
              retired: false,
            },
            { stem: "old-read", name: "old-read", mtimeMs: NOW - 5 * MINUTE, retired: false },
            {
              stem: "untouched",
              name: "untouched",
              mtimeMs: NOW - 48 * 60 * MINUTE,
              retired: false,
            },
            { stem: "archived", name: "archived", mtimeMs: NOW - MINUTE, retired: true },
          ],
        });
        expect(activity.entries).toEqual([
          { name: "file-name", readAt: NOW - 3 * MINUTE, writtenAt: null },
          { name: "old-read", readAt: null, writtenAt: NOW - 5 * MINUTE },
        ]);
      }),
    ),
  );

  it.effect("reads only the end of a long journal, and nothing from a missing one", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        const journal = path.join(dir, "injections.jsonl");
        const filler = line(2 * MINUTE, ["crowded-out"]);
        yield* fs.writeFileString(
          journal,
          filler + line(MINUTE, ["padding".repeat(64)]).repeat(700) + line(0, ["latest"]),
        );
        const entries = ["crowded-out", "latest"].map((name) => ({
          stem: name,
          name,
          mtimeMs: 0,
          retired: false,
        }));
        const long = yield* Activity.read({ journal, nowMs: NOW, entries });
        expect(long.entries).toEqual([{ name: "latest", readAt: NOW, writtenAt: null }]);
        const none = yield* Activity.read({
          journal: path.join(dir, "absent.jsonl"),
          nowMs: NOW,
          entries,
        });
        expect(none.entries).toEqual([]);
      }),
    ),
  );
});
