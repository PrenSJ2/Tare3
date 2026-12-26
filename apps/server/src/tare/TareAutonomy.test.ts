import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TareAutonomy from "./TareAutonomy.ts";
import * as TareCarryOn from "./TareCarryOn.ts";
import * as TareEngine from "./TareEngine.ts";

const THREAD = ThreadId.make("thread-1");
const PROJECT = ProjectId.make("project-1");
const SESSION = "11111111-2222-3333-4444-555555555555";

describe("TareAutonomy", () => {
  it.effect("lets an agent lower its project's dial, never raise it or put its session on it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const claudeHome = yield* fs.makeTempDirectoryScoped({ prefix: "tare-autonomy-" });
      const { autonomy, library } = yield* Effect.all({
        autonomy: TareAutonomy.TareAutonomy,
        library: TareLibrary.TareLibrary,
      }).pipe(
        Effect.provide(
          TareAutonomy.layer.pipe(
            Layer.provide(TareEngine.layer),
            Layer.provide(TareCarryOn.layer),
            Layer.provide(ServerSettings.layerTest()),
            Layer.provideMerge(TareLibrary.layer({ claudeHome })),
            Layer.provide(
              Layer.succeed(ProjectionStore.ProjectionStoreV2, {
                getThreadRecords: () =>
                  Effect.succeed({
                    thread: {
                      projectId: PROJECT,
                      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
                      activeProviderThreadId: "provider-thread-1",
                    },
                    providerThreads: [
                      {
                        id: "provider-thread-1",
                        driver: TareEngine.CLAUDE_DRIVER,
                        nativeThreadRef: { nativeId: SESSION },
                      },
                    ],
                  }),
              } as unknown as ProjectionStore.ProjectionStoreV2["Service"]),
            ),
            Layer.provide(
              ConfigProvider.layer(ConfigProvider.fromUnknown({ TARE_HOME: claudeHome })),
            ),
          ),
        ),
      );
      const onDial = fs
        .readFileString(path.join(claudeHome, "swarm", "autonomy.json"))
        .pipe(Effect.map((text): Record<string, unknown> => JSON.parse(text).panel_sessions ?? {}));

      // The developer turned the project up before this conversation's session was on the dial.
      yield* library.setAutonomyDial({ level: "high", join: [], scope: PROJECT });

      expect((yield* autonomy.lower({ threadId: THREAD, level: "high" })).dial).toBe("high");
      expect(yield* onDial).toEqual({});
      expect((yield* autonomy.lower({ threadId: THREAD, level: "medium" })).dial).toBe("medium");
      expect(yield* onDial).toEqual({});

      // A level typed into the conversation itself wins over the dial, so it goes when the
      // conversation is turned down: by its agent, or by the developer from its control.
      const statePath = path.join(claudeHome, "swarm", "autonomy.json");
      const levels = fs
        .readFileString(statePath)
        .pipe(Effect.map((text): unknown => JSON.parse(text).levels));
      const typeHigh = Effect.gen(function* () {
        const state = JSON.parse(yield* fs.readFileString(statePath));
        yield* fs.writeFileString(
          statePath,
          JSON.stringify({ ...state, levels: { [SESSION]: "high", other: "high" } }),
        );
        expect((yield* autonomy.read(THREAD)).thread).toEqual({ level: "high", from: "own" });
      });
      yield* typeHigh;
      expect((yield* autonomy.lower({ threadId: THREAD, level: "medium" })).thread).toEqual({
        level: "medium",
        from: "project",
      });
      expect(yield* levels).toEqual({ other: "high" });

      yield* typeHigh;
      expect((yield* autonomy.setDial({ threadId: THREAD, level: "normal" })).thread).toEqual({
        level: "normal",
        from: "project",
      });
      expect(yield* levels).toEqual({ other: "high" });
      // Pinned at a level of its own it would stay there; on the dial, the developer turns it up.
      expect((yield* autonomy.setDial({ threadId: THREAD, level: "medium" })).thread).toEqual({
        level: "medium",
        from: "project",
      });

      const raised = yield* Effect.flip(autonomy.lower({ threadId: THREAD, level: "high" }));
      expect(raised.reason).toBe("invalid");
      expect((yield* autonomy.read(THREAD)).dial).toBe("medium");

      expect((yield* autonomy.setDial({ threadId: THREAD, level: "high" })).dial).toBe("high");
      expect(Object.keys(yield* onDial)).toEqual([SESSION]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
