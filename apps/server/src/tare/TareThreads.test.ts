import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as TareThreads from "./TareThreads.ts";

const SESSION = "11111111-2222-3333-4444-555555555555";
const PROJECT = "66666666-7777-8888-9999-000000000000";

const setup = Effect.fn("test.setup")(function* (options: { readonly tareInstalled: boolean }) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "tare-threads-" });
  const claudeHome = path.join(root, "claude");
  const project = path.join(root, "acme");
  const tareBin = path.join(root, "bin", "tare");
  yield* fs.makeDirectory(path.join(claudeHome, "tare", "orchestrator"), { recursive: true });
  yield* fs.writeFileString(
    path.join(claudeHome, "tare", "orchestrator", "notes.log"),
    "2026-12-01  [acme] the release waits on legal\n2026-12-02  [other] not for acme\n",
  );
  yield* fs.makeDirectory(path.join(project, ".tare", "tickets"), { recursive: true });
  yield* fs.writeFileString(
    path.join(project, ".tare", "tickets", "1.md"),
    '---\ntitle: "Ship the beta"\nstate: "In progress"\n---\n\nbody\n',
  );
  yield* fs.writeFileString(
    path.join(project, ".tare", "tickets", "2.md"),
    '---\ntitle: "Old idea"\nstate: "Done"\n---\n',
  );
  if (options.tareInstalled) {
    yield* fs.makeDirectory(path.dirname(tareBin), { recursive: true });
    yield* fs.writeFileString(tareBin, "#!/bin/sh\n");
  }
  const threads = yield* TareThreads.make({ claudeHome, tareBin });
  return { threads, project, tareBin };
});

describe("TareThreads", () => {
  it.effect("puts every conversation on tare's autonomy dial and nothing more", () =>
    Effect.gen(function* () {
      const { threads, project } = yield* setup({ tareInstalled: true });
      const additions = yield* threads.forQuery({
        thread: { tags: [], projectId: PROJECT },
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(additions).toEqual({
        environment: {
          TARE_PANEL_SESSION: SESSION,
          // The project whose dial this conversation follows (`panel_scopes` in autonomy.json).
          TARE_PANEL_SCOPE: PROJECT,
          CLAUDE_CODE_STOP_HOOK_BLOCK_CAP: "60",
        },
        mcpServers: {},
        disallowedTools: [],
        instructions: "",
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps conversations an agent started for itself off the dial, at normal", () =>
    Effect.gen(function* () {
      const { threads, project } = yield* setup({ tareInstalled: true });
      const children = [
        { tags: [], projectId: PROJECT, lineage: { relationshipToParent: "subagent" as const } },
        {
          tags: [],
          projectId: PROJECT,
          lineage: { relationshipToParent: null, workflowStep: true },
        },
        { tags: [], projectId: PROJECT, delegatedFrom: { environmentId: "elsewhere" } },
      ];
      for (const thread of children) {
        const additions = yield* threads.forQuery({
          thread,
          cwd: project,
          nativeThreadId: SESSION,
        });
        // Both blank, so neither an inherited TARE_PANEL_SESSION can put the child on the dial nor
        // an inherited TARE_PANEL_SCOPE can lend it the parent project's level.
        expect(additions.environment).toEqual({ TARE_PANEL_SESSION: "", TARE_PANEL_SCOPE: "" });
      }
      // A fork is still the developer's own conversation.
      const fork = yield* threads.forQuery({
        thread: { tags: [], projectId: PROJECT, lineage: { relationshipToParent: "fork" } },
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(fork.environment.TARE_PANEL_SESSION).toBe(SESSION);
      expect(fork.environment.TARE_PANEL_SCOPE).toBe(PROJECT);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves the scope blank for a conversation with no project to scope it to", () =>
    Effect.gen(function* () {
      const { threads, project } = yield* setup({ tareInstalled: true });
      const additions = yield* threads.forQuery({
        thread: { tags: [] },
        cwd: project,
        nativeThreadId: SESSION,
      });
      // tare then reads the dial every unscoped session follows, as it did before scoping.
      expect(additions.environment).toEqual({
        TARE_PANEL_SESSION: SESSION,
        TARE_PANEL_SCOPE: "",
        CLAUDE_CODE_STOP_HOOK_BLOCK_CAP: "60",
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives a project's orchestrator tare's MCP server and its station brief", () =>
    Effect.gen(function* () {
      const { threads, project, tareBin } = yield* setup({ tareInstalled: true });
      const additions = yield* threads.forQuery({
        thread: { tags: ["orchestrator"], projectId: PROJECT },
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(additions.environment.TARE_STATION).toBe("project");
      expect(additions.environment.TARE_PANEL_SCOPE).toBe(PROJECT);
      expect(additions.mcpServers).toEqual({
        tare: { type: "stdio", command: tareBin, args: ["mcp"], env: { TARE_STATION: "project" } },
      });
      // Its autonomy cap reads tare's router, not this conversation.
      expect(additions.disallowedTools).toEqual(["mcp__tare__start"]);
      expect(additions.instructions).toContain("# You are the orchestrator of acme");
      expect(additions.instructions).toContain("- T-1 [In progress] Ship the beta");
      expect(additions.instructions).not.toContain("Old idea");
      expect(additions.instructions).toContain("[acme] the release waits on legal");
      expect(additions.instructions).not.toContain("not for acme");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves tare's tools out when tare is not installed", () =>
    Effect.gen(function* () {
      const { threads, project } = yield* setup({ tareInstalled: false });
      const additions = yield* threads.forQuery({
        thread: { tags: ["orchestrator"], projectId: PROJECT },
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(additions.mcpServers).toEqual({});
      expect(additions.disallowedTools).toEqual([]);
      expect(additions.instructions).toContain("# You are the orchestrator of acme");
      expect(additions.instructions).not.toContain("propose_memory");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
