import { CARRY_ON_OPENING } from "@t3tools/tare-library/promptSignatures";
import {
  readTraits,
  readTypedSession,
  youCorpus,
  youPrompt,
  type YouSession,
} from "@t3tools/tare-learner/you";
import type { Case } from "./cases.ts";

/** Stands in for git: a Claude Code worktree is its repository, and a project is its folder's name. */
const projectOf = (cwd: string) =>
  cwd
    .replace(/\/\.claude\/worktrees\/[^/]+/, "")
    .split("/")
    .findLast(Boolean) ?? cwd;

/** The case's sessions as the pass reads them from Claude Code transcripts. */
const sessionsOf = (entry: Case): ReadonlyArray<YouSession> =>
  entry.sessions.map(({ cwd, turns }, index) => {
    const transcript = turns
      .map(([who, said]) =>
        JSON.stringify(
          who === "assistant"
            ? { type: "assistant", cwd, message: { content: [{ type: "text", text: said }] } }
            : {
                type: "user",
                cwd,
                message: {
                  content: who === "stand-in" ? `${CARRY_ON_OPENING}\n\n${said}\n` : said,
                },
              },
        ),
      )
      .join("\n");
    const read = readTypedSession(transcript);
    if (!read) throw new Error(`${entry.id}: the pass would not read session ${index + 1}.`);
    return { ...read, stem: `s${index + 1}`, project: projectOf(cwd), size: 0, mtimeMs: -index };
  });

/** The prompt the pass sends for this case, built by the pass's own code. */
export const promptFor = (entry: Case) =>
  youPrompt({ known: entry.known ?? [], leads: entry.leads ?? [], sessions: sessionsOf(entry) });

/**
 * A reply passes on what the pass would propose from it, after every quote is checked: nothing
 * where the case expects nothing, else one trait of the right kind resting on each named project.
 */
export const grade = (entry: Case, reply: string) => {
  const { traits } = readTraits(reply, youCorpus(sessionsOf(entry), entry.leads ?? []));
  const got = traits.map((trait) => `${trait.kind}: ${trait.text}`).join(" | ");
  const { expect } = entry;
  if (expect === "none") {
    return { passed: traits.length === 0, got, why: traits.length ? "a trait for no trait" : "" };
  }
  const matching = traits.filter(
    (trait) =>
      trait.kind === expect.kind &&
      expect.projects.every((project) => trait.evidence.some((e) => e.project === project)),
  );
  if (matching.length === 0) {
    return {
      passed: false,
      got,
      why: `no ${expect.kind} quoted from ${expect.projects.join(" and ")}`,
    };
  }
  return { passed: traits.length === 1, got, why: traits.length > 1 ? "more than one trait" : "" };
};
