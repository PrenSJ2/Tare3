import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as TareHome from "../../testkit/TareHome.ts";
import * as TareContributors from "./TareContributors.ts";
import * as TareEngine from "./TareEngine.ts";
import * as TareThreads from "./TareThreads.ts";

const SESSION = "11111111-2222-3333-4444-555555555555";
const PROJECT = "66666666-7777-8888-9999-000000000000";

const setup = Effect.fn("test.setup")(function* (options: {
  readonly contributors?: ReadonlyArray<TareContributors.TareContributor>;
  readonly nativeAreas?: Record<TareEngine.TareArea, boolean>;
  readonly pythonHooksForced?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "tare-threads-" });
  const claudeHome = path.join(root, "claude");
  const project = path.join(root, "acme");
  yield* fs.makeDirectory(claudeHome, { recursive: true });
  yield* fs.makeDirectory(project, { recursive: true });
  const threads = yield* TareThreads.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(TareContributors.TareContributors, options.contributors ?? []),
        Layer.effect(
          TareEngine.TareEngine,
          TareEngine.make({
            claudeHome,
            pythonHooksForced: options.pythonHooksForced === true,
            ...(options.nativeAreas === undefined ? {} : { nativeAreas: options.nativeAreas }),
          }),
        ),
      ),
    ),
  );
  // What `tare install` and `swarm install` write, with a later modification time each call.
  let saves = 0;
  const registerPythonHooks = Effect.fn("test.registerPythonHooks")(function* (
    hooks: Record<string, ReadonlyArray<unknown>> = {
      Stop: [{ hooks: [{ type: "command", command: '"/opt/bin/swarm-autonomy" Stop' }] }],
      UserPromptSubmit: [
        { matcher: "", hooks: [{ type: "command", command: "/opt/bin/tare prompt-hook" }] },
      ],
      SessionStart: [
        { matcher: "", hooks: [{ type: "command", command: "/opt/bin/tare hookline" }] },
      ],
    },
  ) {
    const settings = path.join(claudeHome, "settings.json");
    yield* fs.writeFileString(settings, JSON.stringify({ hooks }));
    saves += 1;
    yield* fs.utimes(settings, 1_800_000_000 + saves, 1_800_000_000 + saves);
  });
  return { threads, project, registerPythonHooks };
});

const memory: TareContributors.TareContributor = {
  name: "memory",
  area: "injection",
  replaces: "prompt-hook",
  turnContext: (input) => Effect.succeed([{ key: "tare_memory", text: input.sessionId }]),
};
const attention: TareContributors.TareContributor = {
  name: "attention",
  area: "injection",
  replaces: "hookline",
  turnContext: () => Effect.succeed([{ key: "tare_attention", text: "2 proposals wait" }]),
};
const turn = { thread: { tags: [], projectId: PROJECT }, threadId: "thread-1", prompt: "use pnpm" };

describe("TareThreads", () => {
  it.effect("puts every conversation on tare's autonomy dial and nothing more", () =>
    Effect.gen(function* () {
      const { threads, project } = yield* setup({});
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
          // Injection and the supervisor are both Tare3's, so the Python hooks stand down.
          SWARM_SUPERVISOR: "1",
        },
        instructions: "",
        guardsTools: false,
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps conversations an agent started for itself off the dial, at normal", () =>
    Effect.gen(function* () {
      const { threads, project } = yield* setup({});
      const children = [
        {
          id: "thread:subagent:abc",
          tags: [],
          projectId: PROJECT,
          lineage: { relationshipToParent: "subagent" as const },
        },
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
        expect(additions.environment).toEqual({
          TARE_PANEL_SESSION: "",
          TARE_PANEL_SCOPE: "",
          SWARM_SUPERVISOR: "1",
        });
      }
      // A fork is still the developer's own conversation.
      const fork = yield* threads.forQuery({
        thread: { tags: [], projectId: PROJECT, lineage: { relationshipToParent: "fork" } },
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(fork.environment.TARE_PANEL_SESSION).toBe(SESSION);
      expect(fork.environment.TARE_PANEL_SCOPE).toBe(PROJECT);
      // So is a task the orchestrator handed out: it is carried on at the project's level.
      const delegated = yield* threads.forQuery({
        thread: {
          id: "thread:delegated-task:command%3Amcp%3Aabc",
          tags: [],
          projectId: PROJECT,
          lineage: { relationshipToParent: "subagent" },
        },
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(delegated.environment.TARE_PANEL_SESSION).toBe(SESSION);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves the scope blank for a conversation with no project to scope it to", () =>
    Effect.gen(function* () {
      const { threads, project } = yield* setup({});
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
        SWARM_SUPERVISOR: "1",
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives a project's orchestrator its role, and no server or tool of the Python's", () =>
    Effect.gen(function* () {
      const { threads, project } = yield* setup({});
      const additions = yield* threads.forQuery({
        thread: { tags: ["orchestrator"], projectId: PROJECT },
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(additions.environment.TARE_STATION).toBe("project");
      expect(additions.environment.TARE_PANEL_SCOPE).toBe(PROJECT);
      // The role and nothing a process could start: Tare3's own MCP server carries tare's tools.
      expect(Object.keys(additions).toSorted()).toEqual([
        "environment",
        "guardsTools",
        "instructions",
      ]);
      expect(additions.instructions).toContain("# You are the orchestrator of acme");
      expect(additions.instructions).toContain("`tare_note`");
      expect(additions.instructions).not.toContain("tare mcp");

      // What it starts is built from it and so carries its tag, but is no orchestrator.
      const started = yield* threads.forQuery({
        thread: {
          tags: ["orchestrator"],
          projectId: PROJECT,
          lineage: { parentThreadId: "thread:orchestrator", relationshipToParent: "subagent" },
        },
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(started.instructions).toBe("");
      expect(started.environment.TARE_STATION).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("tells an orchestrator what stands now, a ticket filed since it opened included", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // T-1's only conversation is settled, with nothing running on it.
      const { threads, home, root } = yield* TareHome.make({
        conversations: [
          {
            id: "thread-1",
            title: "Beta",
            localTickets: ["1"],
            active: false,
            settled: true,
            readyToSettle: false,
            updatedAtMs: 0,
          },
          {
            id: "thread-2",
            title: "Review the terms",
            localTickets: [],
            active: false,
            settled: false,
            readyToSettle: true,
            updatedAtMs: 0,
          },
        ],
      });
      const project = path.join(root, "acme");
      const tickets = path.join(project, ".tare", "tickets");
      yield* fs.makeDirectory(tickets, { recursive: true });
      yield* fs.makeDirectory(path.join(home, "tare", "orchestrator"), { recursive: true });
      yield* fs.writeFileString(
        path.join(home, "tare", "orchestrator", "notes.log"),
        "2026-12-01  [acme] the release waits on legal\n2026-12-02  [other] not for acme\n",
      );
      yield* fs.writeFileString(
        path.join(tickets, "1.md"),
        '---\ntitle: "Ship the beta"\nstate: "In progress"\n---\n\nbody\n',
      );
      yield* fs.writeFileString(
        path.join(tickets, "2.md"),
        '---\ntitle: "Old idea"\nstate: "Done"\n---\n',
      );
      const orchestrator = { tags: ["orchestrator"], projectId: PROJECT };
      const sent = (cwd: string | null, driver = "codex") =>
        threads.turnContext({
          thread: orchestrator,
          threadId: "thread-o",
          driver,
          nativeThreadId: null,
          cwd,
          prompt: "what is open?",
        });
      const told = (cwd: string | null, driver?: string) =>
        sent(cwd, driver).pipe(
          Effect.map((entries) => entries.find((entry) => entry.key === "tare_brief")?.text),
        );

      const first = yield* told(project);
      expect(first).toContain("tare's brief for acme");
      expect(first).toContain("- T-1 [In progress] Ship the beta");
      expect(first).toMatch(
        /- 1 ticket\(s\) in progress have stalled: .*\n {2}- T-1 Ship the beta\n/,
      );
      expect(first).toMatch(
        /- 1 conversation\(s\) look ready to settle: .*\n {2}- Review the terms \(threadId thread-2\)\n/,
      );
      expect(first).not.toContain("Old idea");
      expect(first).toContain("[acme] the release waits on legal");
      expect(first).not.toContain("not for acme");

      yield* fs.writeFileString(
        path.join(tickets, "3.md"),
        '---\ntitle: "Filed an hour in"\nstate: "Ready"\n---\n',
      );
      // A steer is not told its folder; the brief is still the project's, and current.
      const second = yield* told(null, "claudeAgent");
      expect(second).toContain("- 2 open ticket(s):\n  - T-3 [Ready] Filed an hour in");

      // Claude has the role in its system prompt; every other provider is sent it beside the brief.
      const role = (yield* sent(project)).find((entry) => entry.key === "tare_role");
      expect(role?.text).toContain("# You are the orchestrator of acme");
      expect((yield* sent(project, "claudeAgent")).map((entry) => entry.key)).toEqual([
        "tare_brief",
      ]);

      // Only the orchestrator is briefed.
      expect(
        yield* threads.turnContext({
          ...turn,
          driver: "codex",
          nativeThreadId: null,
          cwd: project,
        }),
      ).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("says nothing over an empty home, and guards what a conversation may do", () =>
    Effect.gen(function* () {
      // The layer the server builds, on a home of its own.
      const { threads, carryOn } = yield* TareHome.make();
      expect(threads.hasTurnContext).toBe(true);
      for (const driver of ["claudeAgent", "codex"]) {
        expect(
          yield* threads.turnContext({ ...turn, driver, nativeThreadId: SESSION, cwd: null }),
        ).toEqual([]);
      }
      expect(
        yield* threads.preToolUse({
          thread: turn.thread,
          threadId: turn.threadId,
          tool: "Write",
          input: {},
          cwd: null,
        }),
      ).toBeNull();
      const additions = yield* threads.forQuery({
        thread: turn.thread,
        cwd: null,
        nativeThreadId: SESSION,
      });
      expect(additions.guardsTools).toBe(true);
      // Both areas are native, so the Python hooks in a Claude process are told to do nothing.
      expect(additions.environment).toHaveProperty("SWARM_SUPERVISOR", "1");

      const run = (command: string) =>
        threads.preToolUse({
          thread: turn.thread,
          threadId: turn.threadId,
          tool: "Bash",
          input: { command },
          cwd: null,
        });
      expect(yield* run("rm -rf ~")).toBeNull();
      yield* carryOn.carriedOn(turn.threadId, "medium");
      expect(yield* run("rm -rf ~")).toBeNull();
      yield* carryOn.carriedOn(turn.threadId, "high");
      expect((yield* run("cd / && sudo rm -rf ~"))?.deny).toContain("`rm -r ~`");
      expect(yield* run("git push --force origin main")).toBeNull();
      yield* carryOn.reset(turn.threadId);
      expect(yield* run("rm -rf ~")).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("tells an agent once which skills are shelved and how to find them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { home, threads, capabilities } = yield* TareHome.make();
      yield* fs.makeDirectory(path.join(home, "skills", "alpha"), { recursive: true });
      yield* fs.writeFileString(
        path.join(home, "skills", "alpha", "SKILL.md"),
        "---\nname: alpha\ndescription: Deploys the site.\n---\n\nBody\n",
      );
      const codexTurn = { ...turn, driver: "codex", nativeThreadId: null, cwd: null };
      expect(yield* threads.turnContext(codexTurn)).toEqual([]);
      yield* capabilities.shelve({ name: "alpha" });
      expect(yield* threads.turnContext(codexTurn)).toEqual([
        {
          key: "tare_capabilities",
          text: [
            "1 capability (1 skill) is shelved and NOT listed anywhere in this context.",
            "Before concluding that no skill or subagent exists for a task, call the tare_capability_lookup tool with what you need. Bring a shelved one back with tare_capability_activate.",
          ].join("\n"),
        },
      ]);
      expect(yield* threads.turnContext(codexTurn)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect.each([
    {
      name: "nothing native yet",
      nativeAreas: { injection: false, supervisor: false },
      forced: false,
      bare: { claude: [], codex: [], standsDown: false },
      hooked: { claude: [], codex: [], standsDown: false },
    },
    {
      name: "injection native, the supervisor still Python",
      nativeAreas: { injection: true, supervisor: false },
      forced: false,
      bare: {
        claude: ["tare_memory", "tare_attention"],
        codex: ["tare_memory", "tare_attention"],
        standsDown: false,
      },
      // Codex runs no hooks, so there is nothing for it to defer to.
      hooked: { claude: [], codex: ["tare_memory", "tare_attention"], standsDown: false },
    },
    {
      name: "both native",
      nativeAreas: { injection: true, supervisor: true },
      forced: false,
      bare: {
        claude: ["tare_memory", "tare_attention"],
        codex: ["tare_memory", "tare_attention"],
        standsDown: true,
      },
      // SWARM_SUPERVISOR silences `prompt-hook`; `hookline` does not read it and still runs.
      hooked: {
        claude: ["tare_memory"],
        codex: ["tare_memory", "tare_attention"],
        standsDown: true,
      },
    },
    {
      name: "both native, TARE3_PYTHON_HOOKS=1",
      nativeAreas: { injection: true, supervisor: true },
      forced: true,
      bare: { claude: [], codex: [], standsDown: false },
      hooked: { claude: [], codex: [], standsDown: false },
    },
  ])("stands down for the Python hooks: $name", (row) =>
    Effect.gen(function* () {
      const { threads, project, registerPythonHooks } = yield* setup({
        contributors: [memory, attention],
        nativeAreas: row.nativeAreas,
        pythonHooksForced: row.forced,
      });
      const observe = Effect.gen(function* () {
        const keys = (driver: string) =>
          threads
            .turnContext({ ...turn, driver, nativeThreadId: SESSION, cwd: project })
            .pipe(Effect.map((entries) => entries.map((entry) => entry.key)));
        const additions = yield* threads.forQuery({
          thread: turn.thread,
          cwd: project,
          nativeThreadId: SESSION,
        });
        return {
          claude: yield* keys("claudeAgent"),
          codex: yield* keys("codex"),
          standsDown: additions.environment.SWARM_SUPERVISOR === "1",
        };
      });
      expect(yield* observe).toEqual(row.bare);
      // Read again on the next call: a running server sees `tare install` without a restart.
      yield* registerPythonHooks();
      expect(yield* observe).toEqual(row.hooked);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does not take another tool's hook for tare's", () =>
    Effect.gen(function* () {
      const { threads, project, registerPythonHooks } = yield* setup({
        contributors: [memory, attention],
        nativeAreas: { injection: true, supervisor: false },
      });
      const command = (text: string) => ({ type: "command", command: text });
      // `install._group_command`: one command hook, `<path>/tare <argument>` and nothing else.
      yield* registerPythonHooks({
        UserPromptSubmit: [
          { hooks: [command("/opt/bin/tare prompt-hook --dry-run")] },
          { hooks: [command("/opt/bin/tare prompt-hook"), command("/opt/bin/lint")] },
        ],
        SessionStart: [{ hooks: [command("/opt/my-tare-tool/run hookline")] }],
        // tare registers `hookline` at session start; under another event it is not tare's.
        Stop: [{ hooks: [command("/opt/bin/tare hookline")] }],
      });
      const entries = yield* threads.turnContext({
        ...turn,
        driver: "claudeAgent",
        nativeThreadId: SESSION,
        cwd: project,
      });
      expect(entries.map((entry) => entry.key)).toEqual(["tare_memory", "tare_attention"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("carries on without a contributor that fails", () =>
    Effect.gen(function* () {
      const failing = (name: string): TareContributors.TareContributor => ({
        name,
        area: null,
        replaces: null,
        turnContext: () =>
          name === "throws"
            ? Effect.die(new Error("boom"))
            : Effect.fail(
                new TareContributors.TareContributorError({ contributor: name, cause: "boom" }),
              ),
        preToolUse: () => {
          throw new Error("boom");
        },
      });
      const { threads, project } = yield* setup({
        nativeAreas: { injection: true, supervisor: false },
        contributors: [
          failing("throws"),
          failing("fails"),
          memory,
          {
            name: "oversized",
            area: null,
            replaces: null,
            turnContext: () =>
              Effect.succeed([{ key: "tare brief", text: `${"é".repeat(6_000)}\n`.repeat(3) }]),
          },
          {
            name: "guard",
            area: "injection",
            replaces: null,
            preToolUse: (input) =>
              Effect.succeed(input.tool === "Write" ? { deny: "the developer keeps these" } : null),
          },
        ],
      });
      const entries = yield* threads.turnContext({
        ...turn,
        driver: "codex",
        nativeThreadId: "codex-thread",
        cwd: project,
      });
      expect(entries).toEqual([
        // Only a Claude conversation has a session tare's files know it by.
        { key: "tare_memory", text: "t3:thread-1" },
        // One whole line short of the 16 KiB a note may hold, under a key that is safe in a tag.
        { key: "tare_brief", text: "é".repeat(6_000) },
      ]);

      const call = { thread: turn.thread, threadId: turn.threadId, cwd: project, input: {} };
      expect(yield* threads.preToolUse({ ...call, tool: "Write" })).toEqual({
        deny: "the developer keeps these",
      });
      expect(yield* threads.preToolUse({ ...call, tool: "Read" })).toBeNull();
      const additions = yield* threads.forQuery({
        thread: turn.thread,
        cwd: project,
        nativeThreadId: SESSION,
      });
      expect(additions.guardsTools).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
