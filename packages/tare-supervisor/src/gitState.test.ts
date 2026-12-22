import { describe, expect, it } from "@effect/vitest";

import { gitOutput, golden } from "../test/golden.ts";
import { REPOSITORY_GIT, repositoryState, WORKSPACE_GIT, workspaceState } from "./gitState.ts";

describe("the repository as the reviewer reads it", () => {
  it("renders one repository as the Python does", () => {
    for (const { git, text } of golden.git) {
      expect(repositoryState(gitOutput(REPOSITORY_GIT, git))).toBe(text);
    }
  });

  it("renders a folder of repositories, flagging edits on a protected branch", () => {
    for (const { trees, now, text } of golden.workspace) {
      const given = trees.map((tree) => ({ name: tree.name, ...gitOutput(WORKSPACE_GIT, tree) }));
      expect(workspaceState(given, now)).toBe(text);
    }
  });
});
