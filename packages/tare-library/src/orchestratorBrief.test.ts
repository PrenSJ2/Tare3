import { describe, expect, it } from "@effect/vitest";

import {
  buildOrchestratorBrief,
  migrateLegacyNotes,
  noteLine,
  parseReadyCache,
  projectRole,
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

const DAY = { year: 2026, month: 12, day: 6 };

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

describe("noteLine", () => {
  it("writes the Python's line: the day, the project as a tag, the note on one line", () => {
    expect(noteLine({ day: DAY, project: "tare", text: "  ship the\nWatch app  first " })).toBe(
      "2026-12-06  [tare] ship the Watch app first\n",
    );
    expect(noteLine({ day: DAY, project: "", text: "for the router" })).toBe(
      "2026-12-06  for the router\n",
    );
  });

  it("keeps the end of a note that is too long", () => {
    const line = noteLine({ day: DAY, project: "tare", text: `${"a".repeat(500)} the point` });
    expect(line).toBe(`2026-12-06  [tare] …${"a".repeat(389)} the point\n`);
  });

  // The Python compares the tag with the raw name, so `My App [beta]` never saw its own notes.
  it("tags a project whose name has spaces or brackets so that it finds its notes again", () => {
    const log = noteLine({ day: DAY, project: "My App [beta]", text: "freeze on Friday" });
    expect(log).toBe("2026-12-06  [My-App-beta-] freeze on Friday\n");
    expect(standingNotes({ log, logPath: "/n.log", project: "My App [beta]" })).toBe(
      "- 2026-12-06  [My-App-beta-] freeze on Friday",
    );
  });

  it("moves the notes a home kept before they were a log", () => {
    expect(migrateLegacyNotes("- 2026-11-01: [tare] first: of many\n\n2026-11-02: second\n")).toBe(
      "2026-11-01  [tare] first: of many\n2026-11-02  second\n",
    );
  });
});

describe("the orchestrator's role", () => {
  it("names Tare3's own tools and none of the Python's", () => {
    const role = projectRole("tare");
    expect(role).toContain("# You are the orchestrator of tare");
    expect(role).toContain("you do not change code in this conversation");
    expect(role).toContain("how the developer works in every project");
    for (const tool of [
      "list_issues",
      "create_issue",
      "link_issue",
      "t3_thread_launch",
      "t3_thread_read",
      "t3_thread_send",
      "t3_thread_list",
      "t3_thread_organize",
      "tare_note",
      "tare_propose_memory",
      "tare_route",
    ]) {
      expect(role, tool).toContain(`\`${tool}\``);
    }
    for (const python of [
      "`note`",
      "`propose_memory`",
      "`status`",
      "`send`",
      "`read`",
      "`start`",
    ]) {
      expect(role, python).not.toContain(python);
    }
  });
});

describe("buildOrchestratorBrief", () => {
  it("names the project's open tickets, its queue, what waits and its notes", () => {
    const brief = buildOrchestratorBrief({
      project: "tare",
      tickets: [
        { key: "T-3", title: "Phone widgets", state: "In progress" },
        { key: "T-2", title: "Watch app", state: "In progress" },
      ],
      stalled: [{ key: "T-2", title: "Watch app" }],
      ready: parseReadyCache(
        JSON.stringify({
          at: 1,
          items: [
            { project: "tare", number: 9, title: "Queue me", url: "u" },
            { project: "tare", number: null, key: "ENG-4", title: "From Linear", url: "u" },
            { project: "vive", number: 3, title: "Not here", url: "u" },
          ],
        }),
      ).items,
      attention: { proposals: 2, due: 1 },
      notes: "- 2026-12-05  [tare] the console moved to Tauri",
    });
    expect(brief).toBe(
      [
        "tare's brief for tare: where things stand now.",
        "",
        "- 2 open ticket(s):",
        "  - T-3 [In progress] Phone widgets",
        "  - T-2 [In progress] Watch app",
        "- 1 ticket(s) in progress have stalled: every conversation on them is settled or has been quiet for a day, with nothing running and nothing waiting on the developer. Restart the work or close the ticket:",
        "  - T-2 Watch app",
        "- 2 issue(s) labelled ready-for-agent, unclaimed:",
        "  - #9 Queue me",
        "  - ENG-4 From Linear",
        "- 2 memory proposal(s) wait for the developer, who decides them in Needs you",
        "- 1 saved fact(s) due for the developer's review, in the Library",
        "",
        "Your standing notes:",
        "- 2026-12-05  [tare] the console moved to Tauri",
      ].join("\n"),
    );
  });

  it("lists the first ten conversations that look ready to settle", () => {
    const lines = buildOrchestratorBrief({
      project: "tare",
      tickets: [],
      settleable: Array.from({ length: 12 }, (_, n) => ({
        id: `thread-${n}`,
        title: `Done\n${n}`,
      })),
      ready: [],
      attention: { proposals: 0, due: 0 },
      notes: "",
    }).split("\n");
    expect(lines[3]).toMatch(/^- 12 conversation\(s\) look ready to settle: /);
    expect(lines[4]).toBe("  - Done 0 (threadId thread-0)");
    expect(lines.slice(14)).toEqual(["  - …and 2 more (call t3_thread_list)"]);
  });

  it("points at the tracker when tickets are not local, and says nothing of what is empty", () => {
    expect(
      buildOrchestratorBrief({
        project: "tare",
        tickets: null,
        ready: [],
        attention: { proposals: 0, due: 0 },
        notes: "",
      }),
    ).toBe(
      "tare's brief for tare: where things stand now.\n\n- This project's tickets live in its tracker: `list_issues` reads them.",
    );
  });

  it("puts how the developer works in every project ahead of the notes, the same text each time", () => {
    const standing = {
      project: "tare",
      tickets: [],
      ready: [],
      attention: { proposals: 0, due: 0 },
      notes: "- 2026-12-05  [tare] the console moved to Tauri",
    };
    const you = "What they keep correcting:\n- Run the tests before saying it works.";
    const brief = buildOrchestratorBrief({ ...standing, you });
    expect(brief).toBe(
      [
        "tare's brief for tare: where things stand now.",
        "",
        "- No open tickets.",
        "",
        "How the developer works, in every project (what they kept under You in the Library):",
        "",
        "What they keep correcting:",
        "- Run the tests before saying it works.",
        "",
        "Your standing notes:",
        "- 2026-12-05  [tare] the console moved to Tauri",
      ].join("\n"),
    );
    expect(buildOrchestratorBrief({ ...standing, you: " " })).toBe(
      buildOrchestratorBrief(standing),
    );
    const long = Array.from({ length: 60 }, (_, n) => `- trait ${n} ${"x".repeat(60)}`).join("\n");
    const held = buildOrchestratorBrief({ ...standing, notes: "", you: long })
      .split("\n\n")
      .at(-1);
    expect(held?.length).toBeLessThanOrEqual(2000);
    expect(long.startsWith(held ?? "no")).toBe(true);
  });

  it("reads a ready queue that is missing or broken as empty and stale", () => {
    expect(parseReadyCache(null)).toEqual({ at: 0, items: [] });
    expect(parseReadyCache("{")).toEqual({ at: 0, items: [] });
    expect(parseReadyCache('{"at": 12.5, "items": "no"}')).toEqual({ at: 12.5, items: [] });
  });
});
