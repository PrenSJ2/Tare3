/**
 * `autonomy.decide`: the reading of a session's own last message, used at `medium` only when
 * the reviewer gave no answer. It never carries on past a question or into production.
 */
import { productionHit } from "./gate.ts";
import { head, pythonRegex, pythonRepr, strip } from "./python.ts";

/** Consecutive continues before a session is handed back whatever it says. */
export const RUNAWAY_LIMIT = 25;

/** How much of the message after the first sign of outstanding work is read as that work. */
const REMAINING_WORK_WINDOW = 700;

export const CONTINUE_INSTRUCTION =
  "Keep going with the work you just described. Do not stop to ask whether to continue; if something is genuinely ambiguous, take the smallest defensible option and say what you assumed. Stop and hand back only if the next step would deploy, release, migrate, push, or touch credentials.";

/** A question aimed at the developer. Checked first, so "let me check with you" is not a plan. */
export const ASKING: ReadonlyArray<string> = [
  String.raw`\bwhich (would|do) you\b`,
  String.raw`\bdo you want\b`,
  String.raw`\bwould you (like|rather|prefer)\b`,
  String.raw`\bshould i\b`,
  String.raw`\blet me know\b`,
  String.raw`\byour call\b`,
  String.raw`\bup to you\b`,
  String.raw`\bconfirm before\b`,
  String.raw`\bwant me to\b`,
  String.raw`\bcheck with you\b`,
  String.raw`\btell me (which|whether|if)\b`,
  String.raw`\bwhat would you\b`,
  String.raw`\bhappy to (do|take|go)\b`,
];

export const OUTSTANDING: ReadonlyArray<string> = [
  String.raw`\blet me \w+`,
  String.raw`\bi'?ll \w+`,
  String.raw`\bi am going to\b`,
  String.raw`\bi'?m going to\b`,
  String.raw`\bnext i\b`,
  String.raw`\bthen i\b`,
  String.raw`\bnext up\b`,
  String.raw`\bafter that\b`,
  String.raw`\bnext steps?\b`,
  String.raw`\bstill (to|need|outstanding|open|left)\b`,
  String.raw`\bremaining\b`,
  String.raw`\bnot (yet|done|finished|implemented|covered)\b`,
  String.raw`\bcarry forward\b`,
  String.raw`\bfollow[- ]ups?\b`,
  String.raw`\boutstanding\b`,
  String.raw`\bleft to do\b`,
  String.raw`\bto ?do\b`,
  String.raw`\bunmerged\b`,
  String.raw`\bunfinished\b`,
];

const asking = ASKING.map((pattern) => pythonRegex(pattern));
const outstanding = pythonRegex(OUTSTANDING.join("|"));

export interface Decision {
  readonly keepGoing: boolean;
  readonly reason: string;
  readonly instruction: string;
}

const stop = (reason: string): Decision => ({ keepGoing: false, reason, instruction: "" });
const carryOn = (reason: string): Decision => ({
  keepGoing: true,
  reason,
  instruction: CONTINUE_INSTRUCTION,
});

export function decide(finalMessage: string | null, continuesSoFar = 0): Decision {
  const text = strip(finalMessage ?? "");
  if (!text) return stop("nothing was said to act on");
  if (continuesSoFar >= RUNAWAY_LIMIT) {
    return stop(`${continuesSoFar} consecutive continues -- handing back`);
  }
  const lowered = text.toLowerCase();
  for (const pattern of asking) {
    const asked = pattern.exec(lowered);
    if (asked) return stop(`it asked you something (${pythonRepr(asked[0])})`);
  }
  const found = outstanding.exec(lowered);
  if (!found) {
    return text.endsWith(":")
      ? carryOn("the message ends mid-thought, on a colon")
      : stop("nothing outstanding named");
  }
  // The gate reads what comes next, not the summary of what was done before it.
  const hit = productionHit(head(lowered.slice(found.index), REMAINING_WORK_WINDOW));
  if (hit) return stop(`the remaining work ${hit.why}`);
  return carryOn(`outstanding work (${pythonRepr(found[0])})`);
}

/** What the developer is shown when neither the reviewer nor this reading carries the session on. */
export const noAnswerNotice = (decision: Decision) =>
  `autonomy: stopped -- the supervisor gave no answer, and ${decision.reason}`;
