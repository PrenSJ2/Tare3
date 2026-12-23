import { describe, expect, it } from "@effect/vitest";

import {
  dialLevel,
  parseAutonomyState,
  scopedDialLevel,
  sessionAutonomy,
  settingsRegisterAutonomyHook,
  withDialLevel,
} from "./autonomy.ts";

// The shape `swarm.autonomy` writes, keys it owns included.
const written = {
  levels: { own: "medium" },
  progress: {},
  plans: {},
  sessions: { own: 2 },
  panel_sessions: { onDial: 1797845400.5, inAcme: 1797845400.5, inOther: 1797845400.5 },
  panel_level: "high",
  panel_levels: { acme: "medium" },
  panel_scopes: { inAcme: "acme", inOther: "other" },
  prompted: { own: 1797845401 },
};

describe("sessionAutonomy", () => {
  it("reads a level as the Stop hook does: its own, its project's, then the dial's, then normal", () => {
    expect(sessionAutonomy(written, "own")).toEqual({ level: "medium", from: "own" });
    expect(sessionAutonomy(written, "inAcme")).toEqual({ level: "medium", from: "project" });
    expect(sessionAutonomy(written, "onDial")).toEqual({ level: "high", from: "dial" });
    expect(sessionAutonomy(written, "stranger")).toEqual({ level: "normal", from: "none" });
  });

  it("reads a project nobody has turned as high, not as the unscoped dial", () => {
    // `panel_level` is written alongside every scoped level so an older tare still obeys the
    // dial; reading it here would hand every untouched project whatever was set last.
    const turnedDown = { ...written, panel_level: "normal" };
    expect(sessionAutonomy(turnedDown, "inOther")).toEqual({ level: "high", from: "project" });
    expect(scopedDialLevel(turnedDown, "unseen")).toEqual({ level: "high", from: "project" });
  });

  it("reads an unknown scoped level string as normal", () => {
    const state = { ...written, panel_levels: { acme: "reckless" } };
    expect(sessionAutonomy(state, "inAcme")).toEqual({ level: "normal", from: "project" });
    expect(scopedDialLevel(state, "acme")).toEqual({ level: "normal", from: "project" });
  });

  it("reads no scope at all as the dial every conversation without a project follows", () => {
    expect(scopedDialLevel(written, null)).toEqual({ level: "high", from: "dial" });
    expect(scopedDialLevel(written, "acme")).toEqual({ level: "medium", from: "project" });
  });

  it("keeps a session off a project's level unless SessionStart scoped it", () => {
    // A `claude` opened in acme by hand is on neither list, whatever acme's dial says.
    expect(sessionAutonomy(written, "byHand")).toEqual({ level: "normal", from: "none" });
  });

  it("reads a dial nobody has turned as high, and an unknown level as normal", () => {
    expect(dialLevel(parseAutonomyState(null))).toBe("high");
    expect(dialLevel(parseAutonomyState('{"panel_level": "hi'))).toBe("high");
    expect(dialLevel({ panel_level: "max" })).toBe("normal");
  });
});

describe("withDialLevel", () => {
  it("turns the project's dial and the global one, keeping every key the Python owns", () => {
    const next = withDialLevel(written, {
      level: "normal",
      join: ["fresh"],
      scope: "acme",
      nowSeconds: 1797845500,
    });
    expect(next).toEqual({
      ...written,
      // Written alongside the scoped level so a tare that predates `panel_levels` still obeys.
      panel_level: "normal",
      panel_levels: { acme: "normal" },
      panel_sessions: { ...written.panel_sessions, fresh: 1797845500 },
      panel_scopes: { inAcme: "acme", inOther: "other", fresh: "acme" },
    });
    expect(sessionAutonomy(next, "fresh")).toEqual({ level: "normal", from: "project" });
    // Another project's conversations are left where they were.
    expect(sessionAutonomy(next, "inOther")).toEqual({ level: "high", from: "project" });
  });

  it("leaves other projects' levels alone", () => {
    const next = withDialLevel(written, {
      level: "high",
      join: ["inOther"],
      scope: "other",
      nowSeconds: 1797845500,
    });
    expect(next.panel_levels).toEqual({ acme: "medium", other: "high" });
    expect(sessionAutonomy(next, "inAcme")).toEqual({ level: "medium", from: "project" });
  });

  it("turns only the global dial, and drops the session's scope, when there is no project", () => {
    const next = withDialLevel(written, {
      level: "medium",
      join: ["inAcme"],
      scope: null,
      nowSeconds: 1797845500,
    });
    expect(next.panel_level).toBe("medium");
    expect(next.panel_levels).toEqual({ acme: "medium" });
    expect(next.panel_scopes).toEqual({ inOther: "other" });
    expect(sessionAutonomy(next, "inAcme")).toEqual({ level: "medium", from: "dial" });
  });

  it("writes no panel_scopes into a file that has none", () => {
    const next = withDialLevel(
      { panel_level: "normal" },
      {
        level: "high",
        join: ["fresh"],
        scope: null,
        nowSeconds: 1000,
      },
    );
    expect(next).toEqual({ panel_level: "high", panel_sessions: { fresh: 1000 } });
  });

  it("keeps the newest 200 sessions on the dial, and trims their scopes with them", () => {
    const panel = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`s${i}`, i]));
    const scopes = Object.fromEntries(Object.keys(panel).map((id) => [id, "acme"]));
    const next = withDialLevel(
      { panel_sessions: panel, panel_scopes: scopes },
      { level: "high", join: ["new"], scope: "acme", nowSeconds: 1000 },
    );
    const kept = Object.keys(next.panel_sessions as object);
    expect(kept).toHaveLength(200);
    expect(kept).not.toContain("s0");
    expect(kept).toContain("new");
    expect(Object.keys(next.panel_scopes as object)).toEqual(kept);
  });
});

describe("settingsRegisterAutonomyHook", () => {
  it("finds the swarm-autonomy Stop hook in Claude Code's settings", () => {
    const settings = {
      hooks: {
        Stop: [{ hooks: [{ type: "command", command: '"/home/.local/bin/swarm-autonomy" Stop' }] }],
      },
    };
    expect(settingsRegisterAutonomyHook(JSON.stringify(settings))).toBe(true);
    expect(settingsRegisterAutonomyHook(JSON.stringify({ hooks: { SessionStart: [] } }))).toBe(
      false,
    );
    expect(settingsRegisterAutonomyHook(null)).toBe(false);
  });
});
