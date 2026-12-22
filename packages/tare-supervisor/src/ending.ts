/**
 * `high`: what the ending judge said, and what the session is told because of it. The judge's
 * half is `swarm.router` (`ending`, `next_reply`); the guards around it and the step from its
 * answer to a verdict are the Stop hook's (`swarm.autonomy_hook`).
 */
import { CLOSE_LINE, FAN_OUT_LINE, isApproach, withApproach } from "./approach.ts";
import type { Turn } from "./conversation.ts";
import type { DecisionEntry } from "./decisionLog.ts";
import { collapse, head, isRecord, pythonStr, strip, truthy } from "./python.ts";
import type { Verdict } from "./screen.ts";

export const ENDING_REPLIES = {
  continue: "continue",
  recommendation: "go with your recommendation",
  next: "that is done -- move on",
} as const;

export const ENDING_ANSWERS = [
  "continue",
  "recommendation",
  "next",
  "waiting",
  "finished",
  "yours",
] as const;
export type EndingAnswer = (typeof ENDING_ANSWERS)[number];

/** How many items one "next" hands out. */
const NEXT_ITEMS = 6;
/** Rounds in a row before `high` hands back whatever the judge says (`supervisor.MAX_ROUNDS`). */
export const MAX_ROUNDS = 25;
/** Turns in a row a carried-on session may run nothing before it is handed back. */
export const IDLE_LIMIT = 2;
const HISTORY_SHOWN = 8;
const REPEAT_OVERLAP = 0.5;

export interface NextItem {
  readonly task: string;
  /** One of `APPROACHES`, or empty. */
  readonly approach: string;
  /** The agenda number the judge named, before it is checked against the agenda. */
  readonly agendaId?: number;
  /** The item's number on the agenda, once it is on it. */
  readonly id?: number;
}

export interface Ending {
  readonly answer: EndingAnswer;
  readonly why: string;
  readonly approach: string;
  /** What is typed back; empty for "waiting", "finished" and "yours". */
  readonly reply: string;
  readonly items?: ReadonlyArray<NextItem>;
}

/** The end of the JSON object that opens at `start`, or -1 when its braces never close. */
function objectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}" && --depth === 0) {
      return i + 1;
    }
  }
  return -1;
}

/**
 * `router._last_object`: the last JSON object in an agent's output. An agent that looked at
 * things first may quote JSON on the way to its answer; its answer is what it ends on.
 */
export function lastObject(output: string): Record<string, unknown> | null {
  let found: Record<string, unknown> | null = null;
  let at = output.indexOf("{");
  while (at >= 0) {
    const end = objectEnd(output, at);
    let data: unknown;
    try {
      data = end < 0 ? undefined : JSON.parse(output.slice(at, end));
    } catch {
      data = undefined;
    }
    if (isRecord(data)) found = data;
    at = output.indexOf("{", data === undefined ? at + 1 : end);
  }
  return found;
}

const lowered = (value: unknown) => strip(truthy(value) ? pythonStr(value) : "").toLowerCase();

/** `router._items`: the "next" items, blank and repeated tasks dropped. */
function nextItems(raw: unknown): NextItem[] {
  const out: NextItem[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    const item = typeof entry === "string" ? { task: entry } : entry;
    if (!isRecord(item)) continue;
    const task = collapse(truthy(item.task) ? pythonStr(item.task) : "");
    if (!task || seen.has(task.toLowerCase())) continue;
    seen.add(task.toLowerCase());
    const how = lowered(item.approach);
    const ref = strip(truthy(item.id) ? pythonStr(item.id) : "").replace(/^#+/, "");
    const agendaId = /^\d+$/.test(ref) ? Number(ref) : 0;
    out.push({
      task: head(task, 600),
      approach: isApproach(how) ? how : "",
      ...(agendaId ? { agendaId } : {}),
    });
    if (out.length >= NEXT_ITEMS) break;
  }
  return out;
}

/** `router.next_reply`: the next item, or all of them to fan out when there are several. */
export function nextReply(items: ReadonlyArray<NextItem>, why = ""): string {
  const done = `That item is done${why ? ` (${why.replace(/\.+$/, "")})` : ""}.`;
  const [first] = items;
  if (first === undefined) return done;
  if (items.length === 1) {
    const ref = first.id ? ` (#${first.id})` : "";
    return (
      withApproach(`${done} Next${ref}: ${first.task}`, first.approach) +
      (first.id ? CLOSE_LINE : "")
    );
  }
  const lines = items.map((item, index) => {
    const how = item.approach === "" || item.approach === "direct" ? "" : ` [${item.approach}]`;
    return `${item.id ? `#${item.id} ` : `${index + 1}. `}${item.task}${how}`;
  });
  return `${[`${done} Next, these items:`, ...lines].join("\n")}\n\n${FAN_OUT_LINE}${CLOSE_LINE}`;
}

/** `router.ending`, from the judge's raw output on: null when it gave no usable answer. */
export function readEnding(output: string | null): Ending | null {
  const data = output === null ? null : lastObject(output);
  if (data === null) return null;
  const answer = strip(pythonStr(data.answer ?? "")).toLowerCase();
  if (!(ENDING_ANSWERS as ReadonlyArray<string>).includes(answer)) return null;
  const why = collapse(truthy(data.why) ? pythonStr(data.why) : "");
  const how = lowered(data.approach);
  const approach = answer in ENDING_REPLIES && isApproach(how) ? how : "";
  if (answer === "next") {
    const items = nextItems(data.items);
    // "move on" to nothing named is a finished session.
    if (items.length === 0) return { answer: "finished", why, approach: "", reply: "" };
    return { answer, why, approach, items, reply: nextReply(items) };
  }
  const reply =
    answer in ENDING_REPLIES ? ENDING_REPLIES[answer as keyof typeof ENDING_REPLIES] : "";
  return { answer: answer as EndingAnswer, why, approach, reply: withApproach(reply, approach) };
}

/** A "next" answer once its items are on the agenda: the reply names them by number. */
export const withAgendaItems = (said: Ending, items: ReadonlyArray<NextItem>): Ending => ({
  ...said,
  items,
  reply: nextReply(items, said.why),
});

/** `_ran_anything`: whether the session used a tool since it was last told something. */
export function ranAnything(turns: ReadonlyArray<Turn>): boolean {
  let ran = false;
  for (const turn of turns) {
    if (turn.role === "TOOL") ran = true;
    else if (turn.role === "DEVELOPER") ran = false;
  }
  return ran;
}

/**
 * The idle guard, before the judge is asked: a session told to carry on that ran nothing, twice
 * running, is waiting on the developer whatever it is told. `idle` is the count to keep.
 */
export function noteIdle(input: {
  readonly continues: number;
  readonly ran: boolean;
  readonly idle: number;
}): { readonly idle: number; readonly handBack: boolean } {
  if (input.continues === 0 || input.ran) return { idle: 0, handBack: false };
  const idle = input.idle + 1;
  return idle >= IDLE_LIMIT ? { idle: 0, handBack: true } : { idle, handBack: false };
}

export const idleHandbackWhy = (lastAssistantText: string) =>
  `it was told to carry on and ran nothing, ${IDLE_LIMIT} times running: ${
    head(collapse(lastAssistantText), 200) || "it says it is waiting on you"
  }`;

/** High never carries on from a guess at what the session meant. */
export const NO_ANSWER_WHY = "the router gave no usable answer";

const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * `_told`: what the judge said to this session since the developer last typed, oldest first.
 * `entries` is the log's recent end; `promptedAtSeconds` is 0 when they have not typed.
 */
export function toldSince(
  entries: ReadonlyArray<DecisionEntry>,
  sessionId: string,
  promptedAtSeconds: number,
): DecisionEntry[] {
  return entries
    .filter((entry) => {
      if (entry.session !== sessionId || entry.by !== "router") return false;
      const at = Date.parse(text(entry.at)) / 1000;
      return (Number.isNaN(at) ? 0 : at) >= promptedAtSeconds;
    })
    .slice(-HISTORY_SHOWN);
}

const HISTORY_WORDS: Readonly<Record<string, string>> = {
  reprompt: "sent it back",
  waiting: "let it wait",
  stop: "let it stop",
  handback: "handed it back",
};

/** `_history`: what the judge is shown of its own earlier answers. */
export const historyLines = (told: ReadonlyArray<DecisionEntry>) =>
  told
    .map((entry) => {
      const event = text(entry.event);
      const items = Array.isArray(entry.items) ? entry.items.map(pythonStr) : [];
      const what = HISTORY_WORDS[event] ?? (entry.event === undefined ? "None" : event);
      return `- ${text(entry.at).slice(11, 16)} ${what} (${text(entry.answer)}): ${text(entry.why)}${
        items.length > 0 ? ` -- items: ${items.join("; ")}` : ""
      }`;
    })
    .join("\n");

const words = (value: string) =>
  new Set((value.toLowerCase().match(/[a-z0-9#.]+/g) ?? []).filter((word) => word.length > 3));

/** `_repeats`: whether `why` is the reason of each of the last two times it was sent back. */
export function repeats(why: string, told: ReadonlyArray<DecisionEntry>): boolean {
  const sent = told.filter((entry) => entry.event === "reprompt").slice(-2);
  if (sent.length < 2 || told.at(-1)?.event !== "reprompt") return false;
  const mine = words(why);
  if (mine.size === 0) return false;
  return sent.every((entry) => {
    const theirs = words(text(entry.why));
    if (theirs.size === 0) return false;
    const shared = [...mine].filter((word) => theirs.has(word)).length;
    return shared / Math.min(mine.size, theirs.size) >= REPEAT_OVERLAP;
  });
}

/**
 * The backstop behind the judge's own "do not repeat yourself": sending the same thing a third
 * time only makes the session stop again, so it is let wait instead.
 */
export const withoutRepeat = (said: Ending, told: ReadonlyArray<DecisionEntry>): Ending =>
  (said.answer === "continue" || said.answer === "recommendation") && repeats(said.why, told)
    ? { ...said, answer: "waiting", reply: "", why: `not saying it a third time: ${said.why}` }
    : said;

const ENDING_ACTIONS: Readonly<Partial<Record<EndingAnswer, Verdict["action"]>>> = {
  finished: "stop",
  yours: "handback",
  waiting: "stop",
};

/**
 * From the judge's answer to what happens. The reason goes with the reply ("continue -- <why>"):
 * a bare "continue" told a session nothing it did not already believe. Not screened for
 * production: at `high` the session does everything the developer would.
 */
export function endingVerdict(said: Ending, continues: number): Verdict {
  const action = ENDING_ACTIONS[said.answer] ?? "reprompt";
  if (action === "reprompt" && continues >= MAX_ROUNDS) {
    return { action: "handback", message: "", why: `${continues} rounds in a row -- handing back` };
  }
  if (said.answer === "next") return { action, message: said.reply, why: said.why };
  const split = said.reply.indexOf("\n\n");
  const reply = split < 0 ? said.reply : said.reply.slice(0, split);
  const how = split < 0 ? "" : said.reply.slice(split + 2);
  const message = action === "reprompt" && said.why ? `${reply} -- ${said.why}` : reply;
  return {
    action,
    message: action === "reprompt" && how ? `${message}\n\n${how}` : message,
    why: said.why,
  };
}
