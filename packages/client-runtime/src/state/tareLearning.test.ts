import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareLearningStatus, TareLesson } from "@t3tools/contracts/tare/learning";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createTareLearningDecisionSource,
  filterTareLearningRows,
  tareLearningPassSignal,
  tareLearningRows,
  tareSkillDraftName,
} from "./tareLearning.ts";

const lesson = (number: number, status: TareLesson["status"]): TareLesson => ({
  number,
  rule: `rule ${number}`,
  why: "",
  project: "acme",
  session: "s1",
  status,
});
const drafts = [{ name: "release-app", description: "cut a release" }];
const outcome = {
  name: "kept-fact",
  used: 3,
  held: 2,
  disputed: 1,
  lastUsed: "",
  lastDisputed: "",
};

describe("tareLearningRows", () => {
  it("puts what waits on the developer first and settled lessons last", () => {
    const rows = tareLearningRows({
      lessons: [lesson(1, "accepted"), lesson(2, "proposed")],
      drafts,
      outcomes: [outcome],
    });
    expect(rows.map((row) => row.key)).toEqual([
      "lesson:2",
      "draft:release-app",
      "outcome:kept-fact",
      "lesson:1",
    ]);
    expect(filterTareLearningRows(rows, "to-decide", "").map((row) => row.key)).toEqual([
      "lesson:2",
      "draft:release-app",
    ]);
    expect(filterTareLearningRows(rows, "all", "CUT release").map((row) => row.key)).toEqual([
      "draft:release-app",
    ]);
  });
});

describe("tareSkillDraftName", () => {
  it("is the draft's folder, whatever the skill calls itself", () => {
    const path = "/home/user/.claude/tare/skill-drafts/release-app/SKILL.md";
    expect(tareSkillDraftName({ state: "draft", path })).toBe("release-app");
    expect(tareSkillDraftName({ state: "live", path })).toBeNull();
    expect(
      tareSkillDraftName({ state: "draft", path: "C:\\drafts\\Bad Name\\SKILL.md" }),
    ).toBeNull();
  });
});

describe("createTareLearningDecisionSource", () => {
  const environmentId = "env-1" as EnvironmentId;
  const make = (canDecide: boolean) => {
    const decided: string[] = [];
    const source = createTareLearningDecisionSource({
      environmentIdAtom: Atom.make<EnvironmentId | null>(environmentId),
      lessonsAtom: () =>
        Atom.make(AsyncResult.success({ lessons: [lesson(1, "rejected"), lesson(2, "proposed")] })),
      draftsAtom: () => Atom.make(AsyncResult.success({ drafts })),
      canDecideAtom: () => Atom.make(canDecide),
      labels: {
        acceptLesson: "Add rule",
        acceptDraft: "Install skill",
        reject: "Reject",
        review: "Review",
        rejectReason: "Why not?",
        rejectReasonHint: "Why not? (optional)",
      },
      acceptLesson: async (_, accepted) => void decided.push(`lesson ${accepted.number}`),
      acceptDraft: async (_, accepted) => void decided.push(`draft ${accepted.name}`),
      rejectLesson: async (_, rejected) => void decided.push(`reject lesson ${rejected.number}`),
      rejectDraft: async (_, rejected) => void decided.push(`reject draft ${rejected.name}`),
      review: async (_, key) => void decided.push(`review ${key}`),
    });
    return { decisions: AtomRegistry.make().get(source.decisionsAtom), decided };
  };

  it("asks about each waiting lesson and skill draft, and never about a settled lesson", async () => {
    const { decisions, decided } = make(true);
    expect(decisions.map((d) => [d.kind, d.where, d.text, d.actions.map((a) => a.label)])).toEqual([
      ["lesson", "acme", "rule 2", ["Add rule", "Reject", "Review"]],
      ["skill", null, "release-app: cut a release", ["Install skill", "Reject", "Review"]],
    ]);
    // Reject opens a field first on every surface, so one press never rejects.
    expect(decisions.map((d) => d.actions[1]!.prompt?.optional)).toEqual([true, true]);
    await decisions[0]!.actions[0]!.run();
    await decisions[1]!.actions[0]!.run();
    await decisions[0]!.actions[1]!.run();
    await decisions[1]!.actions[1]!.run();
    await decisions[1]!.actions[2]!.run();
    expect(decided).toEqual([
      "lesson 2",
      "draft release-app",
      "reject lesson 2",
      "reject draft release-app",
      "review draft:release-app",
    ]);
  });

  it("only offers a review where this client may not decide", () => {
    expect(make(false).decisions.map((d) => d.actions.map((a) => a.id))).toEqual([
      ["review"],
      ["review"],
    ]);
  });
});

describe("tareLearningPassSignal", () => {
  it("asks again while a pass runs and counts the pass once it ends", () => {
    vi.useFakeTimers();
    try {
      const state = (running: boolean): TareLearningStatus => ({
        running,
        standingDown: null,
        everyMinutes: 120,
        nextPassAt: null,
        lastPass: null,
      });
      const query = Atom.make(AsyncResult.success<TareLearningStatus>(state(false)));
      const registry = AtomRegistry.make();
      const seen: string[] = [];
      const stop = registry.subscribe(tareLearningPassSignal(query), (value) => seen.push(value), {
        immediate: true,
      });

      vi.advanceTimersByTime(60_000);
      expect(seen).toEqual(["0:0"]);

      registry.set(query, AsyncResult.success(state(true)));
      vi.advanceTimersByTime(6_000);
      expect(seen.at(-1)).toBe("0:2");

      registry.set(query, AsyncResult.success(state(false)));
      vi.advanceTimersByTime(60_000);
      expect(seen.at(-1)).toBe("1:0");
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
