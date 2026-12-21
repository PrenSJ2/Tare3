import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as LocalIssueTracker from "./LocalIssueTracker.ts";

const project = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "local-tickets-" });
  const tracker = yield* LocalIssueTracker.make;
  return { fs, cwd, tracker, at: { cwd, host: "local", scope: "tickets" } };
});

describe("LocalIssueTracker", () => {
  it.effect("files, moves, comments on and lists tickets kept in the project", () =>
    Effect.gen(function* () {
      const { fs, cwd, tracker, at } = yield* project;
      const first = yield* tracker.create!({
        ...at,
        title: "Notarize: the Mac app",
        body: "Done when Gatekeeper opens it.",
        labels: ["mac"],
        assignees: [],
      });
      yield* tracker.create!({ ...at, title: "Second", body: "", labels: [], assignees: [] });
      expect(first.displayKey).toBe("T-1");

      yield* tracker.setState!({ ...at, key: "1", state: "In progress" });
      yield* tracker.comment!({ ...at, key: "1", body: "Started a conversation." });
      const detail = yield* tracker.getIssue({ ...at, key: "1" });
      expect(detail.title).toBe("Notarize: the Mac app");
      expect(detail.state.name).toBe("In progress");
      expect(detail.comments.map((c) => c.body)).toEqual(["Started a conversation."]);

      yield* tracker.setState!({ ...at, key: "2", state: "Done" });
      const open = yield* tracker.listIssues({
        ...at,
        involvement: "all",
        state: "open",
        limit: 10,
        sort: "updated",
      });
      expect(open.items.map((i) => i.key)).toEqual(["1"]);
      const found = yield* tracker.listIssues({
        ...at,
        involvement: "all",
        state: "all",
        limit: 10,
        sort: "created",
        query: "gatekeeper",
      });
      expect(found.items.map((i) => i.displayKey)).toEqual(["T-1"]);

      const path = yield* Path.Path;
      const text = yield* fs.readFileString(path.join(cwd, ".tare", "tickets", "1.md"));
      expect(text).toContain('state: "In progress"');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses an unknown ticket and an unknown state", () =>
    Effect.gen(function* () {
      const { tracker, at } = yield* project;
      const missing = yield* Effect.flip(tracker.getIssue({ ...at, key: "9" }));
      expect(missing.reason).toBe("not-found");
      yield* tracker.create!({ ...at, title: "One", body: "", labels: [], assignees: [] });
      const bad = yield* Effect.flip(tracker.setState!({ ...at, key: "1", state: "Shipped" }));
      expect(bad.detail).toContain("Backlog");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
