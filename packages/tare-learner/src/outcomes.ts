/**
 * What happened after an entry was injected (`tare/outcomes.py`). `observe` joins the injection
 * log with the corrections the learner read in the same session, once per session: an entry a
 * correction is about is disputed and a contest is filed for the developer; the rest held up.
 * Nothing here changes an entry's status.
 */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { parseJsonObject, pythonJsonIndented, utcIsoSeconds } from "@t3tools/tare-library/format";

import type { Known, Propose } from "./ports.ts";
import { readIfPresent, replaceFile } from "./state.ts";
import { isObject, type Json, strings, strip, text } from "./text.ts";

const TOPIC_SHARED = 3;
const TOPIC_SHARE = 0.25;
const KEEP_SESSIONS = 400;

const STOP = new Set(
  `the and for that this with from have has had are was were not but you your they them
their there then than when what which who will would should could can just into onto
over under only also like more most some such very each every other another about
been being does did doing done use used using make made get got its it's don't do
always never instead rather because before after while still again here where how`.split(/\s+/),
);

const content = (value: string) =>
  new Set(
    (value.toLowerCase().match(/[a-z0-9][a-z0-9_.-]{3,}/g) ?? []).filter((w) => !STOP.has(w)),
  );

/** Whether two texts are about the same subject, which is not the same as saying the same. */
export const aboutSame = (a: string, b: string) => {
  const left = content(a);
  const right = content(b);
  if (!left.size || !right.size) return false;
  const shared = left.intersection(right).size;
  return shared >= TOPIC_SHARED && shared / Math.min(left.size, right.size) >= TOPIC_SHARE;
};

const outcomesPath = Effect.fn("TareLearner.outcomesPath")(function* (claudeHome: string) {
  return (yield* Path.Path).join(claudeHome, "tare", "outcomes.json");
});

const load = Effect.fn("TareLearner.loadOutcomes")(function* (claudeHome: string) {
  const raw = yield* readIfPresent(yield* outcomesPath(claudeHome)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const data: Json = parseJsonObject(Option.getOrElse(raw, () => "")) ?? {};
  const entries: Json = isObject(data.entries) ? data.entries : {};
  const sessions: unknown[] = Array.isArray(data.sessions) ? data.sessions : [];
  return { data, entries, sessions };
});

export interface Outcome {
  readonly name: string;
  readonly used: number;
  readonly held: number;
  readonly disputed: number;
  readonly lastUsed: string;
  readonly lastDisputed: string;
}

const count = (value: unknown) => (typeof value === "number" ? value : 0);

/** Every entry followed through a session, most disputed first, then most used. */
export const readOutcomes = Effect.fn("TareLearner.readOutcomes")(function* (claudeHome: string) {
  const { entries } = yield* load(claudeHome);
  return Object.entries(entries)
    .map(([name, raw]): Outcome => {
      const entry = isObject(raw) ? raw : {};
      return {
        name,
        used: count(entry.used),
        held: count(entry.held),
        disputed: count(entry.disputed),
        lastUsed: text(entry.last_used),
        lastDisputed: text(entry.last_disputed),
      };
    })
    .toSorted((a, b) => b.disputed - a.disputed || b.used - a.used);
});

/** Entry names injected into one session, in order, once each. */
const injectedInto = Effect.fn("TareLearner.injectedInto")(function* (
  claudeHome: string,
  sessionId: string,
) {
  const path = yield* Path.Path;
  const log = yield* readIfPresent(path.join(claudeHome, "tare", "injections.jsonl")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const names: string[] = [];
  for (const line of Option.getOrElse(log, () => "").split(/\r?\n|\r/)) {
    const entry = parseJsonObject(line);
    if (!entry || text(entry.session_id) !== sessionId) continue;
    for (const name of strings(entry.names)) if (!names.includes(name)) names.push(name);
  }
  return names;
});

const said = (item: Json) =>
  strip([item.rule, item.description, item.why, item.how].map(text).join(" "));

/** Score one session's injections against its corrections. A session is scored once. */
export const observe = Effect.fn("TareLearner.observe")(function* (input: {
  readonly claudeHome: string;
  readonly sessionId: string;
  readonly corrections: ReadonlyArray<Json>;
  readonly known: Known;
  readonly propose: Propose;
  readonly root: string | null;
}) {
  const { claudeHome, sessionId } = input;
  const held: string[] = [];
  const disputed: Array<{ readonly name: string; readonly correction: string }> = [];
  const nothing = { held, disputed: [] as string[] };
  if (!sessionId) return nothing;
  const names = yield* injectedInto(claudeHome, sessionId);
  if (!names.length) return nothing;
  if ((yield* load(claudeHome)).sessions.includes(sessionId)) return nothing;

  // A preference shadows a finding of the same name, as `outcomes._bodies` has it.
  const known = yield* input.known;
  const bodies = new Map<string, string>();
  for (const kind of ["finding", "preference"] as const) {
    for (const entry of known.entries) if (entry.kind === kind) bodies.set(entry.name, entry.body);
  }
  const corrections = input.corrections.map(said).filter(Boolean);
  for (const name of names) {
    const body = bodies.get(name);
    if (body === undefined) continue;
    const correction = corrections.find((candidate) => aboutSame(candidate, body));
    if (correction === undefined) held.push(name);
    else disputed.push({ name, correction });
  }

  const filed: string[] = [];
  for (const { name, correction } of disputed) {
    const id = yield* input.propose({
      kind: "contest",
      text: `After it was injected, the developer corrected the session: ${correction}`,
      scope: "project",
      projects: [],
      tools: [],
      tags: [],
      why: "",
      how: "",
      target: name,
      source: sessionId,
      excerpt: correction,
      by: "learner",
      root: input.root,
    });
    if (Option.isSome(id)) filed.push(name);
  }

  const now = utcIsoSeconds(yield* Clock.currentTimeMillis);
  const { data, entries, sessions } = yield* load(claudeHome);
  if (!sessions.includes(sessionId)) {
    sessions.push(sessionId);
    for (const name of names) {
      if (!bodies.has(name)) continue;
      const current = entries[name];
      const entry: Json = isObject(current) ? current : { used: 0, held: 0, disputed: 0 };
      entry.used = count(entry.used) + 1;
      entry.last_used = now;
      if (held.includes(name)) entry.held = count(entry.held) + 1;
      // Counted only when the contest reached the developer.
      if (filed.includes(name)) {
        entry.disputed = count(entry.disputed) + 1;
        entry.last_disputed = now;
      }
      entries[name] = entry;
    }
    yield* replaceFile(
      yield* outcomesPath(claudeHome),
      pythonJsonIndented({ ...data, entries, sessions: sessions.slice(-KEEP_SESSIONS) }),
    );
  }
  return { held, disputed: disputed.map(({ name }) => name) };
});
