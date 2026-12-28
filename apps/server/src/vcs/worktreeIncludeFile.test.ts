// oxlint-disable effecttsgo/node-builtin-import -- Fixtures drive git and write files directly.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "./GitVcsDriver.ts";
import {
  isContainedRelativePath,
  MAX_INCLUDED_ENTRIES,
  parseWorktreeInclude,
} from "./worktreeIncludeFile.ts";

const layerTest = GitVcsDriver.layer.pipe(
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-worktree-include-test-" }),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const sh = (cwd: string, args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });

const write = (root: string, file: string, contents: string) => {
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, file), contents);
};

/** A repository with `tracked` committed and `local` only on disk, and a way to make a worktree. */
const setup = (tracked: Record<string, string>, local: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const root = NodeFS.realpathSync(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "worktree-include-" }),
    );
    const repo = NodePath.join(root, "repo");
    NodeFS.mkdirSync(repo);
    sh(repo, ["init", "-q", "-b", "main"]);
    sh(repo, ["config", "user.name", "Test"]);
    sh(repo, ["config", "user.email", "test@test.com"]);
    for (const [file, contents] of Object.entries(tracked)) write(repo, file, contents);
    sh(repo, ["add", "."]);
    sh(repo, ["commit", "-qm", "initial"]);
    for (const [file, contents] of Object.entries(local)) write(repo, file, contents);
    const driver = yield* GitVcsDriver.GitVcsDriver;
    const create = (name = "thread") =>
      Effect.gen(function* () {
        let warnings: ReadonlyArray<string> = [];
        const { worktree } = yield* driver.createWorktree(
          { cwd: repo, refName: "main", newRefName: name, path: NodePath.join(root, name) },
          {
            progress: {
              onIncludedFilesSkipped: (skipped) =>
                Effect.sync(() => {
                  warnings = skipped;
                }),
            },
          },
        );
        const read = (file: string) => {
          const target = NodePath.join(worktree.path, file);
          return NodeFS.existsSync(target) ? NodeFS.readFileSync(target, "utf8") : null;
        };
        return { path: worktree.path, warnings, read };
      });
    return { root, repo, create };
  });

describe("parseWorktreeInclude", () => {
  it("reads gitignore-style lines and refuses those that leave the repository", () => {
    assert.deepStrictEqual(
      parseWorktreeInclude(
        "\uFEFF# local settings\r\n.env\r\n\n/config/*.local.json  \n!.env.example\n../secrets\nconfig/../../x\nC:\\Users\\me\\.env\n//server/share\n",
      ),
      {
        patterns: [".env", "/config/*.local.json", "!.env.example"],
        refused: ["../secrets", "config/../../x", "C:\\Users\\me\\.env", "//server/share"],
      },
    );
  });
});

describe("isContainedRelativePath", () => {
  it("accepts only plain paths inside the repository and outside .git", () => {
    assert.isTrue(isContainedRelativePath(".env"));
    assert.isTrue(isContainedRelativePath("apps/web/.env.local"));
    for (const unsafe of [
      "",
      "/etc/passwd",
      "../.env",
      "a/../../b",
      "a//b",
      ".git/config",
      "C:/x",
    ]) {
      assert.isFalse(isContainedRelativePath(unsafe), unsafe);
    }
  });
});

describe("worktree creation with .worktreeinclude", () => {
  it.layer(layerTest)((it) => {
    it.effect("copies the ignored files it matches and nothing else", () =>
      Effect.gen(function* () {
        const { create } = yield* setup(
          {
            ".gitignore": ".env*\n*.local.json\nnode_modules/\n",
            ".worktreeinclude": "# secrets\n.env*\n!.env.example\nconfig/*.local.json\n",
            "README.md": "# test\n",
          },
          {
            ".env": "TOKEN=1\n",
            ".env.example": "TOKEN=\n",
            "config/dev.local.json": "{}\n",
            "other.local.json": "{}\n",
            "node_modules/pkg/index.js": "\n",
          },
        );
        const worktree = yield* create();
        assert.strictEqual(worktree.read(".env"), "TOKEN=1\n");
        assert.strictEqual(worktree.read("config/dev.local.json"), "{}\n");
        assert.isNull(worktree.read(".env.example"));
        assert.isNull(worktree.read("other.local.json"));
        assert.isNull(worktree.read("node_modules/pkg/index.js"));
        assert.deepStrictEqual(worktree.warnings, []);
        assert.strictEqual(sh(worktree.path, ["status", "--porcelain"]), "");
      }),
    );

    it.effect("leaves out a matching file that Git does not ignore, with a warning", () =>
      Effect.gen(function* () {
        const { create } = yield* setup(
          { ".gitignore": ".env\n", ".worktreeinclude": ".env\nnotes.txt\n" },
          { ".env": "TOKEN=1\n", "notes.txt": "draft\n" },
        );
        const worktree = yield* create();
        assert.strictEqual(worktree.read(".env"), "TOKEN=1\n");
        assert.isNull(worktree.read("notes.txt"));
        assert.deepStrictEqual(worktree.warnings, [
          "Not copied because Git does not ignore them: notes.txt",
        ]);
      }),
    );

    it.effect("does nothing without a .worktreeinclude", () =>
      Effect.gen(function* () {
        const { create } = yield* setup({ ".gitignore": ".env\n" }, { ".env": "TOKEN=1\n" });
        const worktree = yield* create();
        assert.isNull(worktree.read(".env"));
        assert.deepStrictEqual(worktree.warnings, []);
      }),
    );

    it.effect("warns about lines that leave the repository and copies none of them", () =>
      Effect.gen(function* () {
        const { root, create } = yield* setup(
          { ".gitignore": ".env\n", ".worktreeinclude": "../outside.env\n.env\n" },
          { ".env": "TOKEN=1\n" },
        );
        NodeFS.writeFileSync(NodePath.join(root, "outside.env"), "SECRET=1\n");
        const worktree = yield* create();
        assert.strictEqual(worktree.read(".env"), "TOKEN=1\n");
        assert.isNull(worktree.read("outside.env"));
        assert.deepStrictEqual(worktree.warnings, [
          ".worktreeinclude lines that point outside the repository were skipped: ../outside.env",
        ]);
      }),
    );

    it.effect.skipIf(!symlinksSupported)(
      "does not follow a link out of the repository or write through one in the worktree",
      () =>
        Effect.gen(function* () {
          const { root, repo } = yield* setup(
            {
              ".gitignore": "*.env\nlocal/\n",
              ".worktreeinclude": "*.env\nlocal/\n",
            },
            { "inside.env": "INSIDE=1\n", "local/settings.json": "{}\n" },
          );
          NodeFS.writeFileSync(NodePath.join(root, "outside.txt"), "SECRET=1\n");
          NodeFS.symlinkSync(NodePath.join(root, "outside.txt"), NodePath.join(repo, "leak.env"));
          NodeFS.symlinkSync("inside.env", NodePath.join(repo, "alias.env"));
          // The branch tracks `local` as a link to a folder outside the worktree.
          const outside = NodePath.join(root, "elsewhere");
          NodeFS.mkdirSync(outside);
          sh(repo, ["checkout", "-q", "-b", "linked"]);
          NodeFS.renameSync(NodePath.join(repo, "local"), NodePath.join(root, "local-kept"));
          NodeFS.symlinkSync(outside, NodePath.join(repo, "local"));
          sh(repo, ["add", "-f", "local"]);
          sh(repo, ["commit", "-qm", "link"]);
          sh(repo, ["checkout", "-q", "main"]);
          NodeFS.renameSync(NodePath.join(root, "local-kept"), NodePath.join(repo, "local"));

          const driver = yield* GitVcsDriver.GitVcsDriver;
          let warnings: ReadonlyArray<string> = [];
          const { worktree } = yield* driver.createWorktree(
            { cwd: repo, refName: "linked", newRefName: "thread", path: NodePath.join(root, "wt") },
            {
              progress: {
                onIncludedFilesSkipped: (skipped) =>
                  Effect.sync(() => {
                    warnings = skipped;
                  }),
              },
            },
          );
          assert.strictEqual(
            NodeFS.readFileSync(NodePath.join(worktree.path, "inside.env"), "utf8"),
            "INSIDE=1\n",
          );
          // A link that stays inside the repository arrives as the file it names.
          assert.strictEqual(
            NodeFS.readFileSync(NodePath.join(worktree.path, "alias.env"), "utf8"),
            "INSIDE=1\n",
          );
          assert.isFalse(NodeFS.existsSync(NodePath.join(worktree.path, "leak.env")));
          assert.deepStrictEqual(NodeFS.readdirSync(outside), []);
          assert.deepStrictEqual(warnings, [
            "Not copied because a link leads outside the repository or the worktree: leak.env, local/settings.json",
          ]);
        }),
    );

    it.effect("stops at the entry cap and says so", () =>
      Effect.gen(function* () {
        const local: Record<string, string> = {};
        for (let index = 0; index < MAX_INCLUDED_ENTRIES + 5; index++) {
          local[`cache/${String(index).padStart(5, "0")}.bin`] = "x";
        }
        const { create } = yield* setup(
          { ".gitignore": "cache/\n", ".worktreeinclude": "cache/\n" },
          local,
        );
        const worktree = yield* create();
        assert.strictEqual(
          NodeFS.readdirSync(NodePath.join(worktree.path, "cache")).length,
          MAX_INCLUDED_ENTRIES,
        );
        assert.deepStrictEqual(worktree.warnings, [
          `.worktreeinclude matches more than ${MAX_INCLUDED_ENTRIES} files; only the first ${MAX_INCLUDED_ENTRIES} were considered`,
        ]);
      }),
    );
  });
});
