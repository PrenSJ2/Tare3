/**
 * The reviewer's answer at `medium` (`swarm.supervisor`): read it, then apply the rails in code
 * whatever the model said. A reprompt that would push, publish, destroy or reach production is
 * handed back instead of sent.
 */
import type { TareAutonomyLevel } from "@t3tools/contracts/tareLibrary";
import { CARRY_ON_OPENING } from "@t3tools/tare-library/promptSignatures";

import { instructionProductionHit, productionHit } from "./gate.ts";
import { isRecord, pythonRegex, pythonRepr, pythonStr, strip, truthy } from "./python.ts";

export const ACTIONS = ["stop", "reprompt", "handback"] as const;
export type Action = (typeof ACTIONS)[number];

export interface Verdict {
  readonly action: Action;
  readonly message: string;
  readonly why: string;
}

/** `Verdict.keep_going`: only a reprompt with something to say carries the session on. */
export const keepsGoing = (verdict: Verdict) =>
  verdict.action === "reprompt" && strip(verdict.message) !== "";

const isAction = (value: string): value is Action =>
  (ACTIONS as ReadonlyArray<string>).includes(value);

const stripBackticks = (text: string) => text.replace(/^`+|`+$/g, "");

/** `supervisor.parse`: the reviewer's JSON object, or null when it gave none. */
export function parse(output: string): Verdict | null {
  let text = strip(output);
  if (text.startsWith("```")) {
    text = stripBackticks(text);
    text = strip(text.startsWith("json") ? text.slice(4) : text);
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const action = strip(pythonStr(data.action ?? "")).toLowerCase();
  if (!isAction(action)) return null;
  const said = (value: unknown) => strip(truthy(value) ? pythonStr(value) : "");
  return { action, message: said(data.message), why: said(data.why) };
}

export const OUTWARD = String.raw`\bgit\s+push\b|\bpush\b.{0,40}\b(branch|remote|origin|upstream|changes|commits?)\b|\b(force[- ]push|push\s+--force|push\s+-f)\b|\b(open|create|raise|submit)\b.{0,20}\b(pr|pull request)\b|\bgh\s+(pr|release|repo)\b|\bmerge\b.{0,20}\b(pr|pull request)\b|\b(publish|release|tag)\b.{0,30}\b(package|version|npm|pypi|crate|v\d)|\brm\s+-rf\b|\bgit\s+(reset\s+--hard|clean\s+-f)|\bdrop\s+(table|database)\b|\b(send|post)\b.{0,30}\b(email|message|slack|tweet|comment)\b`;
export const LOCAL_MERGE = String.raw`\bgit\s+(merge|rebase)\b|\bmerge\b.{0,30}\b(main|master|into|back)\b`;

const outward = pythonRegex(OUTWARD, { ignoreCase: true });
const localMerge = pythonRegex(LOCAL_MERGE, { ignoreCase: true });

/** Merging finished work locally is part of the job at `high`, and handed back below it. */
export const mayMergeLocally = (level: TareAutonomyLevel) => level === "high";

/** `supervisor.outward_hit`: the outward-facing or irreversible words in an instruction. */
export function outwardHit(text: string, level: TareAutonomyLevel): string | null {
  const found = outward.exec(text) ?? (mayMergeLocally(level) ? null : localMerge.exec(text));
  return found ? found[0] : null;
}

/** `supervisor.screen`. `limit` 0 is no limit. */
export function screen(
  verdict: Verdict,
  input: {
    readonly continuesSoFar: number;
    readonly limit: number;
    readonly level: TareAutonomyLevel;
  },
): Verdict {
  if (verdict.action !== "reprompt") return verdict;
  const handBack = (why: string): Verdict => ({ action: "handback", message: "", why });
  if (strip(verdict.message) === "") {
    return { action: "stop", message: "", why: verdict.why || "nothing to say" };
  }
  if (input.limit && input.continuesSoFar >= input.limit) {
    return handBack(`${input.continuesSoFar} reprompts in a row -- handing back`);
  }
  const outwardWords = outwardHit(verdict.message, input.level);
  if (outwardWords !== null) {
    return handBack(
      `the next instruction is yours to give (${pythonRepr(outwardWords)}) -- outward-facing or irreversible`,
    );
  }
  const lowered = verdict.message.toLowerCase();
  const hit = productionHit(lowered) ?? instructionProductionHit(lowered);
  if (hit) {
    return handBack(
      `the next instruction would reach production (${pythonRepr(hit.phrase)}: ${hit.why})`,
    );
  }
  return verdict;
}

/** `supervisor.as_instruction`: how a reprompt reads to the session it is sent to. */
export const asInstruction = (verdict: Verdict) => `${CARRY_ON_OPENING}\n\n${verdict.message}\n`;

/** What the developer is shown when a session is let stop: the hook's closing `_tell`. */
export const stopNotice = (verdict: Verdict, waiting = false) =>
  `autonomy: ${
    waiting ? "waiting" : verdict.action === "handback" ? "handing back to you" : "done"
  } -- ${verdict.why}`;
