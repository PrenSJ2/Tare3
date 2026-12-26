import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ROUTE_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as TareHomeServices from "./TareHomeServices.ts";
import * as TareModel from "./TareModel.ts";
import * as TareRouter from "./TareRouter.ts";

const ZENTRIX = ProjectId.make("project-zentrix");
const QUORBA = ProjectId.make("project-quorba");

const setup = Effect.fn("setup")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "tare-router-" }));
  const home = path.join(root, "claude");
  const code = path.join(root, "code");
  yield* fs.makeDirectory(home, { recursive: true });
  const asked: Array<string> = [];
  const router = yield* TareRouter.make({
    claudeHome: home,
    projectsRoot: null,
    newProjectsRoot: path.join(root, "managed"),
    projects: Effect.succeed([
      {
        id: ZENTRIX,
        path: path.join(code, "zentrix"),
        liveSessions: 0,
        lastActive: 1_800_000_000,
        titles: ["Tidy the billing export"],
      },
      { id: QUORBA, path: path.join(code, "quorba"), liveSessions: 0, lastActive: 0, titles: [] },
    ]),
  }).pipe(
    Effect.provide(
      yield* Layer.build(
        Layer.merge(
          TareHomeServices.layer,
          Layer.succeed(
            TareModel.TareModel,
            TareModel.TareModel.of({
              ask: (question) =>
                Effect.sync(() => {
                  asked.push(question.signature);
                  return Option.none();
                }),
            }),
          ),
        ).pipe(
          Layer.provideMerge(NodeCrypto.layer),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ TARE_HOME: home }))),
        ),
      ),
    ),
  );
  const logged = fs.readFileString(path.join(home, "swarm", "routes.jsonl")).pipe(
    Effect.map((text) =>
      text
        .split("\n")
        .filter(Boolean)
        .map((line): unknown => JSON.parse(line)),
    ),
  );
  return { router, code, asked, logged, path };
});

it.layer(NodeServices.layer)("TareRouter", (it) => {
  it.effect("sends a prompt that names one project there, asking no model where", () =>
    Effect.gen(function* () {
      const { router, code, asked, logged, path } = yield* setup();
      const route = yield* router.route({ prompt: "fix the login bug in zentrix" });
      expect(route).toMatchObject({
        kind: "project",
        project: "zentrix",
        path: path.join(code, "zentrix"),
        projectId: ZENTRIX,
        forced: false,
      });
      expect(route.id).toMatch(/^[0-9a-f]{12}$/);
      expect(asked).not.toContain(ROUTE_PROMPT_SIGNATURE);
      expect(yield* logged).toEqual([
        expect.objectContaining({ id: route.id, kind: "project", approach: route.approach }),
      ]);
    }),
  );

  it.effect("never guesses: a call that fails leaves the choice with the developer", () =>
    Effect.gen(function* () {
      const { router, asked, logged } = yield* setup();
      const route = yield* router.route({
        prompt: "tidy up the billing export so finance can read the totals",
      });
      expect(route.kind).toBe("ambiguous");
      expect(route.projectId).toBeNull();
      expect(route.candidates.map((candidate) => candidate.name)).toContain("zentrix");
      expect(route.candidateProjectIds).toContain(ZENTRIX);
      expect(route.approach).toBe("");
      expect(asked).toContain(ROUTE_PROMPT_SIGNATURE);
      expect(yield* logged).toHaveLength(1);
    }),
  );

  it.effect("takes a named target as given, and turns away a folder that is no project", () =>
    Effect.gen(function* () {
      const { router, code, path } = yield* setup();
      const named = yield* router.route({ prompt: "add a changelog", target: "quorba" });
      expect(named).toMatchObject({ kind: "project", projectId: QUORBA, forced: true });
      const stray = yield* router.route({
        prompt: "add a changelog",
        target: path.join(code, "elsewhere"),
      });
      expect(stray.kind).toBe("ambiguous");
      expect(stray.projectId).toBeNull();
    }),
  );
});
