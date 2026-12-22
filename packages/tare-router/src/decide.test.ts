import { describe, expect, it } from "@effect/vitest";

import { golden } from "../test/golden.ts";
import { approach, readApproach } from "./approach.ts";
import {
  address,
  buildPrompt,
  decide,
  MODEL_PROJECTS,
  parse,
  PROMPT_CHARS,
  type Decision,
} from "./decide.ts";
import { routedLine } from "./routeLog.ts";
import { ordinaryIn, type KnownProject, type RouterWorld } from "./rules.ts";

const world: RouterWorld = {
  projectsRoot: "/work/code",
  rootEntries: golden.root_entries,
  holdsProjects: true,
  home: "/Users/dev",
  ordinary: ordinaryIn(`${golden.ordinary.words.join("\n")}\n`),
};

const knownFor = (names: ReadonlyArray<string> | null): ReadonlyArray<KnownProject> =>
  names === null ? golden.known : golden.known.filter((project) => names.includes(project.name));

/** A seam that raises, or hands back something that is not text, has not answered. */
const answerOf = (raw: unknown) => (typeof raw === "string" && raw !== "raises" ? raw : null);

function decided(
  input: Parameters<typeof decide>[0],
  raw: unknown,
): { readonly decision: Decision; readonly asked: string | null } {
  const step = decide(input);
  return "ask" in step
    ? { decision: step.answered(answerOf(raw)), asked: step.ask }
    : { decision: step, asked: null };
}

describe("the router decides as the Python does", () => {
  it("shows the model the same prompt, capped as the Python caps it", () => {
    expect([MODEL_PROJECTS, PROMPT_CHARS]).toEqual([
      golden.constants.MODEL_PROJECTS,
      golden.constants.PROMPT_CHARS,
    ]);
    for (const { prompt, known, named, text } of golden.build_prompt) {
      const projects = golden.known.slice(0, known);
      expect(
        buildPrompt(
          prompt,
          projects,
          golden.known.filter((project) => named.includes(project.name)),
          world,
        ),
        prompt.slice(0, 40),
      ).toBe(text);
    }
    const many = Array.from({ length: 45 }, (_, n) => ({
      name: `proj-${n}`,
      path: `/work/many/proj-${n}`,
      live_sessions: 0,
      last_active: null,
    }));
    expect(buildPrompt("which one", many, [], world)).toBe(golden.build_prompt_many);
  });

  it("reads the model's object from the first brace only", () => {
    for (const { output, parsed } of golden.parse) {
      expect(parse(output), output).toEqual(parsed);
    }
  });

  it("decides by rule where it can, asks where it cannot, and never guesses", () => {
    for (const row of golden.decide) {
      const { decision, asked } = decided(
        {
          prompt: row.prompt,
          target: row.target,
          forced: row.forced,
          known: knownFor(row.known),
          world,
        },
        row.raw,
      );
      const label = `${row.prompt} | ${row.target} | ${String(row.raw).slice(0, 40)}`;
      expect(decision, label).toEqual(row.decision);
      expect(asked, label).toBe(row.asked);
    }
  });

  it("does not route work for no project when no folder holds the projects", () => {
    for (const row of golden.decide_without_root) {
      const { decision } = decided(
        {
          prompt: row.prompt,
          target: row.target,
          forced: row.forced,
          known: knownFor(row.known),
          world: { ...world, holdsProjects: false },
        },
        row.raw,
      );
      expect(decision, row.prompt).toEqual(row.decision);
    }
  });

  it("picks the approach from the prompt's words, else from one answer", () => {
    for (const row of golden.approach) {
      const step = approach(row.prompt);
      const chosen = "ask" in step ? readApproach(row.raw) : step;
      expect(
        [chosen.approach, chosen.why, "ask" in step ? step.ask : null],
        row.prompt.slice(0, 60),
      ).toEqual([row.approach, row.why, row.asked]);
    }
  });

  it("writes the line the Python writes to routes.jsonl", () => {
    const lines = golden.route.map((row) => {
      const where = address(row.prompt, row.target, golden.known, world);
      const { decision } = decided(
        {
          prompt: where.text,
          target: where.target,
          forced: where.forced,
          known: golden.known,
          world,
        },
        row.raw,
      );
      const step = approach(where.text);
      const how = "ask" in step ? readApproach(row.how) : step;
      const kept = decision.kind === "project" || decision.kind === "new";
      const expected = row.route as { id: string; at: string };
      const line = routedLine({
        ...decision,
        id: expected.id,
        at: expected.at,
        prompt: where.text,
        knowledge: [],
        forced: where.forced,
        approach: kept ? how.approach : "",
        approach_why: kept ? how.why : "",
      });
      expect(JSON.parse(line), row.prompt).toEqual(row.route);
      return line;
    });
    expect(lines.join("")).toBe(golden.route_log.text);
  });
});
