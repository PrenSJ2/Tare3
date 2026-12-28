/**
 * A scratch tare home with the `TareThreads` the server builds over it: the real contributors,
 * the real engine, and tare's own services reading that home.
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as TareCapabilities from "@t3tools/tare-capabilities/TareCapabilities";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as TareCarryOn from "../src/tare/TareCarryOn.ts";
import * as TareHomeServices from "../src/tare/TareHomeServices.ts";
import * as TareThreads from "../src/tare/TareThreads.ts";
import * as TareTicketConversations from "../src/tare/TareTicketConversations.ts";

const tareHook = (matcher: string, argument: string) => [
  { matcher, hooks: [{ type: "command", command: `/opt/bin/tare ${argument}` }] },
];

/** What `tare install` writes to the home's settings: the three hooks tare's memory runs on. */
const PYTHON_HOOK_SETTINGS = JSON.stringify({
  hooks: {
    UserPromptSubmit: tareHook("", "prompt-hook"),
    SessionStart: tareHook("", "hookline"),
    PreToolUse: tareHook("Write|Edit|MultiEdit|NotebookEdit|Bash", "guard-hook"),
  },
});

export const make = Effect.fn("TareHome.make")(function* (
  options: {
    /** The project's conversations, as the orchestrator's brief reads them. */
    readonly conversations?: ReadonlyArray<TareTicketConversations.TareTicketConversation>;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "tare-home-" }));
  const home = path.join(root, "claude");
  const preferences = path.join(home, "brain", "preferences");
  yield* fs.makeDirectory(preferences, { recursive: true });
  const services = yield* Layer.build(
    TareThreads.layer.pipe(
      Layer.provide(
        Layer.succeed(TareTicketConversations.TareTicketConversations, () =>
          Effect.succeed(options.conversations ?? []),
        ),
      ),
      Layer.provideMerge(Layer.mergeAll(TareHomeServices.layer, TareCarryOn.layer)),
      Layer.provide(NodeCrypto.layer),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ TARE_HOME: home }))),
    ),
  );

  /** A preference as `tare remember` files it. */
  const savePreference = (input: {
    readonly name: string;
    readonly when: ReadonlyArray<string>;
    readonly body: string;
    readonly projects?: ReadonlyArray<string>;
  }) =>
    fs.writeFileString(
      path.join(preferences, `${input.name}.md`),
      [
        "---",
        `name: ${input.name}`,
        "type: preference",
        `scope: ${input.projects === undefined ? "universal" : "project"}`,
        `applies_when: [${input.when.join(", ")}]`,
        "tools: []",
        `projects: [${(input.projects ?? []).join(", ")}]`,
        "learned: 2026-11",
        "source:",
        "superseded_by: null",
        "---",
        "",
        input.body,
        "",
      ].join("\n"),
    );

  const registerPythonHooks = fs.writeFileString(
    path.join(home, "settings.json"),
    PYTHON_HOOK_SETTINGS,
  );

  return {
    root,
    home,
    threads: Context.get(services, TareThreads.TareThreads),
    memory: Context.get(services, TareMemory.TareMemory),
    capabilities: Context.get(services, TareCapabilities.TareCapabilities),
    carryOn: Context.get(services, TareCarryOn.TareCarryOn),
    savePreference,
    registerPythonHooks,
    injections: fs
      .readFileString(path.join(home, "tare", "injections.jsonl"))
      .pipe(Effect.orElseSucceed(() => "")),
  };
});
