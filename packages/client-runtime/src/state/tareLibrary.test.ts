import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  tareMemoryAttention,
  type TareAutonomyLevel,
  type TareAutonomyState,
  type TareMemoryEntry,
  type TareProposal,
  type TareSkill,
} from "@t3tools/contracts/tareLibrary";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createTareProposalDecisionSource,
  filterTareMemoryRows,
  formatTareLibraryDay,
  groupTareMemoryRows,
  groupTareSkills,
  tareAutonomyApplies,
  tareAutonomyChoiceChanges,
  tareAutonomyDeciding,
  tareAutonomyFit,
  tareAutonomyRefreshSignal,
  tareMemoryFilterFromKey,
  tareMemoryNeedsYouDecisions,
  tareMemoryProjects,
  tareMemoryRows,
  tareProjectLabel,
  tareWhere,
  TARE_QUICK_REJECT_REASON,
} from "./tareLibrary.ts";

const entry = (name: string, patch: Partial<TareMemoryEntry> = {}): TareMemoryEntry => ({
  name,
  kind: "finding",
  path: `/home/.claude/brain/findings/${name}.md`,
  summary: name,
  body: name,
  scope: "project",
  projects: ["tare"],
  tools: [],
  appliesWhen: [],
  status: "active",
  statusNote: "",
  confidence: "verified",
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
  links: [],
  backlinks: [],
  ...patch,
});

const proposal = (id: string, patch: Partial<TareProposal> = {}): TareProposal => ({
  id,
  kind: "finding",
  text: `proposal ${id}`,
  at: 0,
  when: [],
  scope: "project",
  projects: ["nearbound"],
  tools: [],
  why: "",
  how: "",
  target: "",
  source: "",
  excerpt: "",
  by: "session",
  duplicateOf: "",
  unsupported: [],
  also: [],
  ...patch,
});

describe("tare library rows", () => {
  const rows = tareMemoryRows({
    entries: [
      entry("settled"),
      entry("archived-one", { status: "archived" }),
      entry("overdue", { due: true }),
      entry("uv", { scope: "universal", projects: [] }),
    ],
    proposals: [proposal("a1")],
  });

  it("puts what needs the developer first, then live entries, then put-away ones", () => {
    expect(rows.map((row) => row.key)).toEqual([
      "proposal:a1",
      "entry:overdue",
      "entry:settled",
      "entry:uv",
      "entry:archived-one",
    ]);
  });

  it("filters by the chips the page shows", () => {
    const keys = (filter: string, query = "") =>
      filterTareMemoryRows(rows, tareMemoryFilterFromKey(filter), query).map((row) => row.key);
    expect(keys("needs-a-look")).toEqual(["proposal:a1", "entry:overdue"]);
    expect(keys("everywhere")).toEqual(["entry:uv"]);
    expect(keys("project:nearbound")).toEqual(["proposal:a1"]);
    expect(keys("all", "settled")).toEqual(["entry:settled"]);
    expect(tareMemoryProjects(rows)).toEqual(["tare", "nearbound"]);
  });

  it("puts the project holding the most first, and one with only proposals after it", () => {
    const projects = tareMemoryProjects(
      tareMemoryRows({
        entries: [entry("kept", { projects: ["shop"] })],
        proposals: ["p1", "p2", "p3"].map((id) => proposal(id, { projects: ["src"] })),
      }),
    );
    expect(projects).toEqual(["shop", "src"]);
  });

  it("reads a folder that is no project without its hash", () => {
    expect(tareProjectLabel("nightshift__dispatch__ed8f73186fce")).toEqual({
      label: "nightshift / dispatch",
      unlinked: true,
    });
    expect(tareProjectLabel("t3-0abe4b4b-31d4f41f8c6953fd")).toEqual({
      label: "t3-0abe4b4b",
      unlinked: true,
    });
    expect(tareProjectLabel("dough.tax")).toEqual({ label: "dough.tax", unlinked: false });
    expect(tareProjectLabel("my__notes")).toEqual({ label: "my__notes", unlinked: false });
    // The app's title for a repository is what is shown; the name it is filed under is kept.
    expect(tareWhere("project", ["src", "shop"], [], mSource, { src: "Mutaris" })).toBe(
      "Mutaris, shop",
    );
    expect(tareWhere("project", ["shop", "nightshift__dispatch__ed8f73186fce"], [], mSource)).toBe(
      "shop, nightshift / dispatch",
    );
  });
});

const skill = (name: string, patch: Partial<TareSkill> = {}): TareSkill => ({
  id: `skill:${name}`,
  name,
  kind: "skill",
  origin: "user",
  plugin: null,
  state: "live",
  description: "",
  path: `/home/.claude/skills/${name}/SKILL.md`,
  draftedByTare: false,
  offered: 0,
  usedAfterOffer: 0,
  invocations: 0,
  lastUsed: null,
  needsFix: false,
  ...patch,
});

describe("tare library groups", () => {
  it("splits memory into what is due, what waits, and what tare keeps", () => {
    const rows = tareMemoryRows({
      entries: [
        entry("finding"),
        entry("pref", { kind: "preference" }),
        entry("disputed", { status: "contested" }),
        entry("overdue", { due: true }),
        entry("replaced", { supersededBy: "pref" }),
      ],
      proposals: [proposal("b2")],
    });
    expect(
      groupTareMemoryRows(rows).map((group) => [group.key, group.rows.map((row) => row.key)]),
    ).toEqual([
      ["due", ["entry:disputed", "entry:overdue"]],
      ["waiting", ["proposal:b2"]],
      ["preferences", ["entry:pref"]],
      ["findings", ["entry:finding"]],
      ["set-aside", ["entry:replaced"]],
    ]);
  });

  it("puts skills to fix or decide first and orders used ones by use", () => {
    const groups = groupTareSkills([
      skill("quiet"),
      skill("often", { invocations: 9 }),
      skill("broad", { needsFix: true, invocations: 2 }),
      skill("sometimes", { invocations: 3 }),
      skill("draft", { state: "draft", origin: "draft" }),
      skill("away", { state: "shelved" }),
    ]);
    expect(groups.map((group) => [group.key, group.skills.map((one) => one.name)])).toEqual([
      ["needs-a-fix", ["broad"]],
      ["drafts", ["draft"]],
      ["used-most", ["often", "sometimes"]],
      ["live", ["quiet"]],
      ["shelved", ["away"]],
    ]);
  });
});

describe("tare library days", () => {
  it("writes a day or a month in the reader's locale and leaves anything else as it came", () => {
    expect(formatTareLibraryDay("2026-11-21", "en-US")).toBe("Nov 21, 2026");
    expect(formatTareLibraryDay("2026-11", "en-US")).toBe("Nov 1, 2026");
    expect(formatTareLibraryDay("soon", "en-US")).toBe("soon");
    expect(formatTareLibraryDay("2026-13-01", "en-US")).toBe("2026-13-01");
  });
});

describe("createTareProposalDecisionSource", () => {
  const environmentId = "env-1" as EnvironmentId;
  const make = (canDecide: boolean) => {
    const decided: string[] = [];
    const source = createTareProposalDecisionSource({
      environmentIdAtom: Atom.make<EnvironmentId | null>(environmentId),
      memoryAtom: () =>
        Atom.make(
          AsyncResult.success({
            entries: [entry("kept")],
            proposals: [
              proposal("a1", { at: 1_800_000_000, projects: ["tare"] }),
              proposal("b2", { scope: "universal", projects: [] }),
              proposal("c3", { scope: "tool", projects: [], tools: ["OpenScreen"] }),
              // A link tare suggests waits in the Library and is never asked about here.
              proposal("d4", { kind: "link", target: "kept" }),
            ],
          }),
        ),
      canDecideAtom: () => Atom.make(canDecide),
      labels: {
        keep: "Keep",
        reject: "Reject",
        review: "Review",
        rejectReason: "Why not?",
        rejectReasonHint: "Why not? (optional)",
      },
      keep: async (_, p) => void decided.push(`keep ${p.id}`),
      reject: async (_, p, reason) => void decided.push(`reject ${p.id}: ${reason}`),
      review: async (_, p) => void decided.push(`review ${p.id}`),
    });
    return { decisions: AtomRegistry.make().get(source.decisionsAtom), decided };
  };

  it("asks about each waiting proposal, kept from Needs you or reviewed in the Library", async () => {
    const { decisions, decided } = make(true);
    expect(decisions.map((d) => [d.where, d.text, d.actions.map((a) => a.id)])).toEqual([
      ["tare", "proposal a1", ["keep", "reject", "review"]],
      [null, "proposal b2", ["keep", "reject", "review"]],
      ["OpenScreen", "proposal c3", ["keep", "reject", "review"]],
    ]);
    expect(decisions[0]!.raisedAt).toBe("2027-01-15T08:00:00.000Z");
    await decisions[0]!.actions[0]!.run();
    await decisions[1]!.actions[1]!.run();
    await decisions[1]!.actions[2]!.run();
    expect(decided).toEqual(["keep a1", `reject b2: ${TARE_QUICK_REJECT_REASON}`, "review b2"]);
  });

  it("asks why not on reject only, and records what was typed or the stock reason", async () => {
    const { decisions, decided } = make(true);
    const [keep, reject, review] = decisions[0]!.actions;
    expect([keep!.prompt, review!.prompt]).toEqual([undefined, undefined]);
    expect(reject!.prompt).toEqual({
      label: "Why not?",
      placeholder: "Why not? (optional)",
      optional: true,
    });
    await reject!.run("  already covered by the deploy note ");
    await reject!.run("   ");
    expect(decided).toEqual([
      "reject a1: already covered by the deploy note",
      `reject a1: ${TARE_QUICK_REJECT_REASON}`,
    ]);
  });

  it("only offers a review where this client may not decide", () => {
    expect(make(false).decisions.map((d) => d.actions.map((a) => a.id))).toEqual([
      ["review"],
      ["review"],
      ["review"],
    ]);
  });
});

describe("tare memory in Needs you", () => {
  it("counts what the attention line counts: waiting proposals and live entries due", () => {
    const attention = tareMemoryAttention({
      entries: [
        entry("due", { due: true, reviewBy: "2026-11-02" }),
        entry("older", { due: true, reviewBy: "2026-10-01" }),
        entry("fresh"),
        entry("archived", { due: true, status: "archived" }),
        entry("replaced", { due: true, supersededBy: "due" }),
      ],
      proposals: [
        proposal("a", { at: 1797845400 }),
        proposal("b", { at: 1797845300 }),
        proposal("link", { kind: "link", at: 1 }),
      ],
    });
    expect(attention).toEqual({
      proposals: 2,
      due: 2,
      oldestProposalAt: 1797845300,
      oldestDue: "2026-10-01",
    });
  });

  it("gives one row for proposals and one for reviews, none when nothing waits", async () => {
    const opened: string[] = [];
    const decisions = tareMemoryNeedsYouDecisions({
      attention: { proposals: 3, due: 1, oldestProposalAt: 0, oldestDue: "2026-10-01" },
      proposalsText: (n) => `${n} proposals`,
      dueText: (n) => `${n} due`,
      openLabel: "Review",
      open: async () => opened.push("library"),
    });
    expect(decisions.map((d) => [d.key, d.kind, d.text, d.raisedAt])).toEqual([
      ["tare-memory:proposals", "memory", "3 proposals", "1970-01-01T00:00:00.000Z"],
      ["tare-memory:due", "memory", "1 due", "2026-10-01"],
    ]);
    await decisions[0]!.actions[0]!.run();
    expect(opened).toEqual(["library"]);
    const none = { proposals: 0, due: 0, oldestProposalAt: null, oldestDue: null };
    expect(
      tareMemoryNeedsYouDecisions({
        attention: none,
        proposalsText: String,
        dueText: String,
        openLabel: "",
        open: async () => undefined,
      }),
    ).toEqual([]);
  });
});

describe("tareAutonomyFit", () => {
  it("flags high under a mode that asks before commands, and any carrying on in plan mode", () => {
    const fitOf = (
      level: "normal" | "medium" | "high",
      runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access",
      interactionMode: "default" | "plan" = "default",
    ) => tareAutonomyFit({ level, runtimeMode, interactionMode });
    expect(fitOf("normal", "approval-required", "plan")).toBe("fits");
    expect(fitOf("medium", "approval-required")).toBe("fits");
    expect(fitOf("high", "approval-required")).toBe("waits-for-approvals");
    expect(fitOf("high", "auto-accept-edits")).toBe("waits-for-approvals");
    expect(fitOf("high", "auto")).toBe("fits");
    expect(fitOf("high", "full-access")).toBe("fits");
    expect(fitOf("medium", "full-access", "plan")).toBe("plans-only");
  });
});

describe("tareAutonomyApplies", () => {
  const providers = [
    { instanceId: "claude", driver: "claudeAgent" },
    { instanceId: "codex", driver: "codex" },
  ];
  const thread = (
    instanceId: string,
    options: {
      relationshipToParent?: "fork" | "subagent" | null;
      workflowStep?: boolean;
      delegatedFrom?: unknown;
      runtime?: { providerInstanceId: string } | null;
    } = {},
  ) => ({
    lineage: {
      relationshipToParent: options.relationshipToParent ?? null,
      ...(options.workflowStep === undefined ? {} : { workflowStep: options.workflowStep }),
    },
    delegatedFrom: options.delegatedFrom ?? null,
    modelSelection: { instanceId },
    runtime: options.runtime ?? null,
  });

  it("shows the control on a Claude conversation the user started, forks included", () => {
    expect(tareAutonomyApplies({ thread: thread("claude"), providers })).toBe(true);
    expect(
      tareAutonomyApplies({
        thread: thread("claude", { relationshipToParent: "fork" }),
        providers,
      }),
    ).toBe(true);
  });

  it("hides it where autonomy does nothing: other providers, or not known yet", () => {
    expect(tareAutonomyApplies({ thread: thread("codex"), providers })).toBe(false);
    expect(tareAutonomyApplies({ thread: thread("claude"), providers: undefined })).toBe(false);
    // The provider running it now wins over the one it was created with.
    expect(
      tareAutonomyApplies({
        thread: thread("claude", { runtime: { providerInstanceId: "codex" } }),
        providers,
      }),
    ).toBe(false);
  });

  it("shows it on any provider once this server's own supervisor carries conversations on", () => {
    expect(tareAutonomyApplies({ thread: thread("codex"), providers, native: true })).toBe(true);
    expect(
      tareAutonomyApplies({ thread: thread("codex"), providers: undefined, native: true }),
    ).toBe(true);
    expect(
      tareAutonomyApplies({
        thread: thread("codex", { relationshipToParent: "subagent" }),
        providers,
        native: true,
      }),
    ).toBe(false);
  });

  it("hides it on conversations an agent started for itself, which stay at normal", () => {
    for (const options of [
      { relationshipToParent: "subagent" as const },
      { workflowStep: true },
      { delegatedFrom: { environmentId: "elsewhere" } },
    ]) {
      expect(tareAutonomyApplies({ thread: thread("claude", options), providers })).toBe(false);
    }
  });

  it("says the supervisor is deciding only while the conversation is stopped", () => {
    const deciding = (state: { deciding?: boolean }, status: "completed" | "running") =>
      tareAutonomyDeciding({ state, thread: { latestRun: { status } } }, mSource);

    expect(deciding({ deciding: true }, "completed")?.detail).toContain("Choose Normal");
    // The developer typed, or the carry-on was sent: the conversation is running again.
    expect(deciding({ deciding: true }, "running")).toBeNull();
    expect(deciding({}, "completed")).toBeNull();
  });

  it("turns a conversation down from its own level even when the dial is already there", () => {
    const own = (level: TareAutonomyLevel) => ({ level, from: "own" as const });
    expect(tareAutonomyChoiceChanges({ dial: "normal", thread: null }, "normal")).toBe(false);
    expect(tareAutonomyChoiceChanges({ dial: "normal", thread: null }, "medium")).toBe(true);
    expect(tareAutonomyChoiceChanges({ dial: "normal", thread: own("high") }, "normal")).toBe(true);
    // The control never raises a conversation's own level, so there is nothing to send.
    expect(tareAutonomyChoiceChanges({ dial: "high", thread: own("medium") }, "high")).toBe(false);
  });

  it("asks again after a stop, while the supervisor decides, and then no more", () => {
    vi.useFakeTimers();
    try {
      const state = (deciding: boolean): TareAutonomyState => ({
        installed: true,
        native: true,
        dial: "medium",
        thread: { level: "medium", from: "project" },
        ...(deciding ? { deciding } : {}),
      });
      const shell = Atom.make<{ latestRun: { runId: string; status: string } | null } | null>({
        latestRun: { runId: "run-1", status: "running" },
      });
      const query = Atom.make(AsyncResult.success<TareAutonomyState>(state(false)));
      const registry = AtomRegistry.make();
      const signal = tareAutonomyRefreshSignal(shell, query);
      const seen: string[] = [];
      const stop = registry.subscribe(signal, (value) => seen.push(value), { immediate: true });

      vi.advanceTimersByTime(60_000);
      expect(seen).toEqual(["run-1:running:0"]);

      // The read the stop sets off beat the supervisor to it: one more read finds it deciding.
      registry.set(shell, { latestRun: { runId: "run-1", status: "completed" } });
      vi.advanceTimersByTime(1_500);
      expect(seen.at(-1)).toBe("run-1:completed:1");
      registry.set(query, AsyncResult.success(state(true)));
      vi.advanceTimersByTime(6_000);
      expect(seen.at(-1)).toBe("run-1:completed:3");

      // It let the conversation stop: nothing more is asked.
      registry.set(query, AsyncResult.success(state(false)));
      vi.advanceTimersByTime(60_000);
      expect(seen.at(-1)).toBe("run-1:completed:3");

      // A server that never says it has finished is not asked for ever.
      registry.set(shell, { latestRun: { runId: "run-2", status: "completed" } });
      registry.set(query, AsyncResult.success(state(true)));
      vi.advanceTimersByTime(3_600_000);
      expect(seen.at(-1)).toBe("run-2:completed:80");
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
