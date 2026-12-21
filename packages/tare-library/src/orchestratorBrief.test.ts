import type { TareMemoryEntry } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import {
  buildOrchestratorBrief,
  parseReadyCache,
  projectMemory,
  standingNotes,
} from "./orchestratorBrief.ts";

// As `orchestrator.note` writes them: day, then a project tag unless the router wrote it.
const LOG = [
  "2026-12-01  [tare] ship the Watch app before the phone",
  "2026-12-02  a router note about every project",
  "2026-12-03  [all] Friday deploys need a second pair of eyes",
  "2026-12-04  [vive] keep the gates closed",
  "2026-12-05  [tare] the console moved to Tauri",
].join("\n");

const entry = (name: string, patch: Partial<TareMemoryEntry> = {}): TareMemoryEntry => ({
  name,
  kind: "finding",
  path: `/home/.claude/brain/findings/${name}.md`,
  summary: `${name} holds`,
  body: name,
  scope: "project",
  projects: ["tare"],
  tools: [],
  appliesWhen: [],
  status: "active",
  statusNote: "",
  confidence: null,
  supersededBy: null,
  evidence: null,
  source: "",
  commit: null,
  savedOn: null,
  lastConfirmed: null,
  reviewBy: "2027-01-01",
  due: false,
  injected: 0,
  injectedRecently: 0,
  ...patch,
});

describe("standingNotes", () => {
  it("gives a project's orchestrator its own notes and those for all, newest last", () => {
    expect(standingNotes({ log: LOG, logPath: "/n.log", project: "tare" })).toBe(
      [
        "- 2026-12-01  [tare] ship the Watch app before the phone",
        "- 2026-12-03  [all] Friday deploys need a second pair of eyes",
        "- 2026-12-05  [tare] the console moved to Tauri",
      ].join("\n"),
    );
  });

  it("says where the older notes are when it shows only the newest", () => {
    expect(standingNotes({ log: LOG, logPath: "/n.log", project: null, keep: 2 })).toBe(
      [
        "(3 older notes are in /n.log)",
        "- 2026-12-04  [vive] keep the gates closed",
        "- 2026-12-05  [tare] the console moved to Tauri",
      ].join("\n"),
    );
  });
});

describe("buildOrchestratorBrief", () => {
  it("names the project's open tickets, its queue, its memory and its notes", () => {
    const brief = buildOrchestratorBrief({
      project: "tare",
      tareTools: true,
      tickets: [{ key: "T-2", title: "Watch app", state: "In progress" }],
      ready: parseReadyCache(
        JSON.stringify({
          at: 1,
          items: [
            { project: "tare", number: 9, title: "Queue me", url: "u" },
            { project: "vive", number: 3, title: "Not here", url: "u" },
          ],
        }),
      ),
      memory: projectMemory(
        [
          entry("kept"),
          entry("elsewhere", { projects: ["vive"] }),
          entry("gone", { status: "archived" }),
        ],
        "tare",
      ),
      attention: { proposals: 2, due: 1 },
      notes: "- 2026-12-05  [tare] the console moved to Tauri",
    });
    expect(brief).toContain("# You are the orchestrator of tare");
    expect(brief).toContain("you do not change code in this conversation");
    for (const tool of ["create_issue", "t3_thread_launch", "link_issue", "t3_thread_read"]) {
      expect(brief).toContain(`\`${tool}\``);
    }
    expect(brief).toContain("propose_memory");
    expect(brief).toContain("- 1 open ticket(s):\n  - T-2 [In progress] Watch app");
    expect(brief).toContain("  - #9 Queue me");
    expect(brief).not.toContain("Not here");
    expect(brief).toContain("- 2 memory proposal(s) wait for the person");
    expect(brief).toContain("- 1 saved fact(s) due for review");
    expect(brief).toContain("- (finding) kept holds");
    expect(brief).not.toContain("elsewhere holds");
    expect(brief).not.toContain("gone holds");
    expect(brief).toContain("## Your standing notes\n\n- 2026-12-05  [tare] the console moved");
  });

  it("points at the tracker when tickets are not local, and leaves tare's tools out without them", () => {
    const brief = buildOrchestratorBrief({
      project: "tare",
      tareTools: false,
      tickets: null,
      ready: [],
      memory: [],
      attention: { proposals: 0, due: 0 },
      notes: "",
    });
    expect(brief).toContain("`list_issues` reads them");
    expect(brief).not.toContain("propose_memory");
    expect(brief).not.toContain("standing notes");
  });
});
