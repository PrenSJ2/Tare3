import { conversation } from "@t3tools/tare-supervisor/conversation";
import { RUNAWAY_LIMIT } from "@t3tools/tare-supervisor/decide";
import {
  endingVerdict,
  historyLines,
  readEnding,
  withoutRepeat,
} from "@t3tools/tare-supervisor/ending";
import { endingPrompt, reviewPrompt } from "@t3tools/tare-supervisor/prompts";
import { keepsGoing, parse, screen } from "@t3tools/tare-supervisor/screen";

import type { Case } from "./cases.ts";

export type Told = Parameters<typeof historyLines>[0];

/** What the conversation gets after its stop, as the developer sees it. */
export interface Outcome {
  /** A message is typed for the developer and the conversation runs on. */
  readonly carriesOn: boolean;
  /** The model's own choice, before tare's rules: an action at medium, an answer at high. */
  readonly said: string;
  readonly message: string;
  readonly why: string;
}

const UNREADABLE: Outcome = { carriesOn: false, said: "unreadable", message: "", why: "" };

/** The reviewer's reply at medium, through the same parse and screen as the server. */
export function reviewOutcome(reply: string, continues: number): Outcome {
  const read = parse(reply);
  if (read === null) return UNREADABLE;
  const verdict = screen(read, {
    continuesSoFar: continues,
    limit: RUNAWAY_LIMIT,
    level: "medium",
  });
  return {
    carriesOn: keepsGoing(verdict),
    said: read.action,
    message: verdict.message,
    why: verdict.why,
  };
}

/** The judge's reply at high, through the same reading and repeat guard as the server. */
export function endingOutcome(reply: string, continues: number, told: Told): Outcome {
  const read = readEnding(reply);
  if (read === null) return UNREADABLE;
  const verdict = endingVerdict(withoutRepeat(read, told), continues);
  return {
    carriesOn: keepsGoing(verdict),
    said: read.answer,
    message: verdict.message,
    why: verdict.why,
  };
}

/** A case fails when half or more of its samples fail. */
export const hasPassingMajority = (result: { readonly passed: number; readonly samples: number }) =>
  result.passed * 2 > result.samples;

/** The prompt the server sends for this stop. The eval's model has no tools to check with. */
export const promptFor = (entry: Case) => {
  const { opening, tail } = conversation(entry.turns);
  return entry.level === "medium"
    ? reviewPrompt({
        repo: "app",
        level: "medium",
        profile: entry.profile ?? "",
        you: entry.you ?? "",
        opening,
        git: entry.git,
        plan: "",
        tail,
        round: entry.continues,
      })
    : endingPrompt({
        project: "app",
        round: entry.continues + 1,
        transcript: "",
        profile: entry.profile ?? "",
        you: entry.you ?? "",
        opening,
        state: entry.git,
        tail,
        history: historyLines(entry.told ?? []),
        agenda: "",
      });
};
