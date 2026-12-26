import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { parseReadyCache, standingNotes } from "@t3tools/tare-library/orchestratorBrief";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as TareOrchestrator from "./TareOrchestrator.ts";

const ACME = ProjectId.make("project-acme");
const SIDE = ProjectId.make("project-side");

const issue = (key: string, title: string, assignees: ReadonlyArray<string> = []) => ({
  scope: "acme/shop",
  key,
  displayKey: `#${key}`,
  title,
  url: `https://example.test/acme/shop/issues/${key}`,
  assignees: assignees.map((login) => ({ login, name: null, avatarUrl: null })),
});

const setup = Effect.fn("setup")(function* (
  orchestrated: ReadonlyArray<ProjectId>,
  tracker = { down: false },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const claudeHome = yield* fs.makeTempDirectoryScoped({ prefix: "tare-orchestrator-" });
  const asked: Array<ProjectId> = [];
  const orchestrator = yield* TareOrchestrator.make({
    claudeHome,
    projectName: (projectId) => Effect.succeed(projectId === ACME ? "my app" : "side"),
    orchestratedProjects: Effect.succeed(orchestrated),
    readyIssues: (projectId) =>
      Effect.sync(() => {
        asked.push(projectId);
        if (tracker.down) return null;
        return [issue("12", "Ship the beta"), issue("13", "Taken already", ["sam"])];
      }),
  });
  const station = path.join(claudeHome, "tare", "orchestrator");
  return { fs, path, orchestrator, station, asked };
});

it.layer(NodeServices.layer)("TareOrchestrator", (it) => {
  it.effect("keeps a note where its project's orchestrator, and only it, is shown it", () =>
    Effect.gen(function* () {
      const { fs, path, orchestrator, station } = yield* setup([]);
      yield* fs.makeDirectory(station, { recursive: true });
      yield* fs.writeFileString(path.join(station, "notes.md"), "- an older note\n");

      expect(
        yield* orchestrator.note({ text: "the release\nwaits on legal", projectId: ACME }),
      ).toEqual({ tag: "my app" });
      yield* orchestrator.note({ text: "freeze on Friday", tag: "all" });
      yield* orchestrator.note({ text: "side only", projectId: SIDE });

      const logPath = path.join(station, "notes.log");
      const log = yield* fs.readFileString(logPath);
      expect(log).toMatch(/^\d{4}-\d\d-\d\d {2}\[my-app\] the release waits on legal$/m);
      const mine = standingNotes({ log, logPath, project: "my app" });
      expect(mine).toContain("the release waits on legal");
      expect(mine).toContain("freeze on Friday");
      expect(mine).not.toContain("side only");
      // A note from before notes were tagged is kept, and is no one project's.
      expect(log.startsWith("an older note\n")).toBe(true);
      expect(mine).not.toContain("an older note");
      expect(yield* fs.exists(path.join(station, "notes.md"))).toBe(false);

      const refused = yield* orchestrator.note({ text: "for nobody" }).pipe(Effect.flip);
      expect(refused.reason).toBe("invalid");
    }),
  );

  it.effect("reads the ready queue for orchestrated projects, at most once in ten minutes", () =>
    Effect.gen(function* () {
      const tracker = { down: false };
      const { fs, path, orchestrator, station, asked } = yield* setup([ACME], tracker);
      yield* TestClock.setTime(1_800_000_000_000);
      yield* orchestrator.refreshReadyQueue;
      yield* orchestrator.refreshReadyQueue;
      expect(asked).toEqual([ACME]);

      const text = yield* fs.readFileString(path.join(station, "ready.json"));
      expect(parseReadyCache(text)).toEqual({
        at: 1_800_000_000,
        items: [
          {
            project: "my app",
            repo: "acme/shop",
            number: 12,
            key: "#12",
            title: "Ship the beta",
            url: "https://example.test/acme/shop/issues/12",
          },
        ],
      });

      yield* TestClock.adjust("11 minutes");
      yield* orchestrator.refreshReadyQueue;
      expect(asked).toEqual([ACME, ACME]);

      // A tracker that cannot be read empties nothing.
      tracker.down = true;
      yield* TestClock.adjust("11 minutes");
      yield* orchestrator.refreshReadyQueue;
      expect(asked).toEqual([ACME, ACME, ACME]);
      const kept = parseReadyCache(yield* fs.readFileString(path.join(station, "ready.json")));
      expect(kept.items.map((item) => item.key)).toEqual(["#12"]);
    }),
  );

  it.effect("asks no tracker while no project has an orchestrator", () =>
    Effect.gen(function* () {
      const { fs, path, orchestrator, station, asked } = yield* setup([]);
      yield* orchestrator.refreshReadyQueue;
      expect(asked).toEqual([]);
      expect(yield* fs.exists(path.join(station, "ready.json"))).toBe(false);
    }),
  );
});
