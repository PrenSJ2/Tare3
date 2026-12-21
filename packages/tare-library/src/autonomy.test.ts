import { describe, expect, it } from "@effect/vitest";

import {
  dialLevel,
  parseAutonomyState,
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
  panel_sessions: { onDial: 1797845400.5 },
  panel_level: "high",
  prompted: { own: 1797845401 },
};

describe("sessionAutonomy", () => {
  it("reads a level as the Stop hook does: its own, then the dial's, then normal", () => {
    expect(sessionAutonomy(written, "own")).toEqual({ level: "medium", from: "own" });
    expect(sessionAutonomy(written, "onDial")).toEqual({ level: "high", from: "dial" });
    expect(sessionAutonomy(written, "stranger")).toEqual({ level: "normal", from: "none" });
  });

  it("reads a missing, torn or unknown dial as normal", () => {
    expect(dialLevel(parseAutonomyState(null))).toBe("normal");
    expect(dialLevel(parseAutonomyState('{"panel_level": "hi'))).toBe("normal");
    expect(dialLevel({ panel_level: "max" })).toBe("normal");
  });
});

describe("withDialLevel", () => {
  it("turns the dial and joins the session, keeping every key the Python owns", () => {
    const next = withDialLevel(written, "medium", ["fresh"], 1797845500);
    expect(next).toEqual({
      ...written,
      panel_level: "medium",
      panel_sessions: { onDial: 1797845400.5, fresh: 1797845500 },
    });
    expect(sessionAutonomy(next, "fresh")).toEqual({ level: "medium", from: "dial" });
  });

  it("keeps the newest 200 sessions on the dial", () => {
    const panel = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`s${i}`, i]));
    const next = withDialLevel({ panel_sessions: panel }, "high", ["new"], 1000);
    const kept = Object.keys(next.panel_sessions as object);
    expect(kept).toHaveLength(200);
    expect(kept).not.toContain("s0");
    expect(kept).toContain("new");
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
