/**
 * What is left to do in a repository (`swarm.strategy`'s agenda), in `<claude home>/swarm/
 * strategy.json`, which also holds the Python's per-session state: keys unknown here are written
 * back as read. The Python rewrites it under `flock`, which Node lacks, so writes go one at a
 * time and replace the file by rename.
 */
import { utcIsoSeconds } from "@t3tools/tare-library/format";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { NextItem } from "./ending.ts";
import { collapse, head, isRecord, pythonJsonIndent, pythonStr } from "./python.ts";

export const AGENDA_STATUSES = ["open", "given", "done", "dropped"] as const;
export type AgendaStatus = (typeof AGENDA_STATUSES)[number];

/** Open items are all kept; the oldest closed ones go once the list is longer than this. */
const AGENDA_KEPT = 60;

export type StrategyState = Record<string, unknown>;
type Item = Record<string, unknown>;

export interface AgendaItem {
  readonly id: number;
  readonly task: string;
  readonly status: string;
  /** The conversation it was given to. */
  readonly session: string;
}

export class TareAgendaError extends Schema.TaggedError<TareAgendaError>()("TareAgendaError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Could not ${this.operation} the agenda.`;
  }
}

const norm = (task: unknown) => collapse(typeof task === "string" ? task.toLowerCase() : "");
const rank = (status: unknown) =>
  Math.max(0, (AGENDA_STATUSES as ReadonlyArray<unknown>).indexOf(status));
const idOf = (item: Item) => Math.trunc(Number(item.id ?? 0)) || 0;

/** The state in the file's text, or null when that is not a JSON object. */
function stateIn(text: string): StrategyState | null {
  try {
    const state: unknown = JSON.parse(text);
    return isRecord(state) ? state : null;
  } catch {
    return null;
  }
}

/** A file that is missing or is not a JSON object reads as no state, as it does in the Python. */
export const parseStrategyState = (text: string | null): StrategyState =>
  (text === null ? null : stateIn(text)) ?? {};

/** Reads of a file that does not parse before it is taken to hold nothing. */
const TORN_READS = 4;

/** `json.dumps(state, indent=1)`. */
export const renderStrategyState = (state: StrategyState) => pythonJsonIndent(state);

const itemsOf = (state: StrategyState, repo: string): Item[] => {
  const agenda = isRecord(state.agenda) ? state.agenda[repo] : undefined;
  return Array.isArray(agenda) ? agenda.filter(isRecord) : [];
};

const view = (item: Item): AgendaItem => ({
  id: idOf(item),
  task: typeof item.task === "string" ? item.task : "",
  status: typeof item.status === "string" ? item.status : "open",
  session: typeof item.session === "string" ? item.session : "",
});

/** `strategy.agenda`. */
export const agendaItems = (state: StrategyState, repo: string) => itemsOf(state, repo).map(view);

/** `strategy.render_agenda`: the agenda as the ending judge reads it. */
export const renderAgenda = (items: ReadonlyArray<AgendaItem>) =>
  items
    .map((item) => {
      const who =
        item.status === "given" && item.session ? `, given to ${item.session.slice(0, 8)}` : "";
      return `#${item.id} [${item.status}${who}] ${item.task}`;
    })
    .join("\n");

interface AddOptions {
  readonly status?: AgendaStatus;
  /** The conversation the items are given to. */
  readonly session?: string;
  readonly approach?: string;
}

const withItems = (state: StrategyState, repo: string, items: Item[]): StrategyState => ({
  ...state,
  agenda: { ...(isRecord(state.agenda) ? state.agenda : {}), [repo]: items },
});

/**
 * `strategy.add_items`: add the tasks not already listed (by text). One already there takes the
 * new status only when that moves it forward.
 */
export function addItems(
  state: StrategyState,
  repo: string,
  tasks: ReadonlyArray<string>,
  options: AddOptions & { readonly at: string },
): { readonly state: StrategyState; readonly added: ReadonlyArray<AgendaItem> } {
  const status = options.status ?? "open";
  const session = options.session ? { session: options.session } : {};
  const items = itemsOf(state, repo).map((item) => ({ ...item }));
  const added: Item[] = [];
  for (const raw of tasks) {
    const task = collapse(raw);
    if (!task) continue;
    const same = items.find((item) => norm(item.task) === norm(task));
    if (same !== undefined) {
      if (rank(status) > rank(same.status ?? "open")) {
        Object.assign(same, { status, at: options.at, ...session });
      }
      continue;
    }
    const item: Item = {
      id: Math.max(0, ...items.map(idOf)) + 1,
      task: head(task, 600),
      status,
      at: options.at,
      ...session,
      ...(options.approach ? { approach: options.approach } : {}),
    };
    items.push(item);
    added.push(item);
  }
  const closed = items.filter((item) => item.status === "done" || item.status === "dropped");
  const dropped = new Set(closed.slice(0, Math.max(0, items.length - AGENDA_KEPT)));
  return {
    state: withItems(
      state,
      repo,
      items.filter((item) => !dropped.has(item)),
    ),
    added: added.map(view),
  };
}

/** `strategy.mark`: set an item's status, found by its number or by the start of its text. */
export function markItem(
  state: StrategyState,
  repo: string,
  ref: string,
  status: AgendaStatus,
  session = "",
): { readonly state: StrategyState; readonly item: AgendaItem | null } {
  const items = itemsOf(state, repo);
  const number = ref.replace(/^#+/, "");
  const index = items.findIndex(
    (item) => pythonStr(item.id) === number || norm(item.task).startsWith(norm(ref)),
  );
  const found = items[index];
  if (found === undefined) return { state, item: null };
  const marked = { ...found, status, ...(session ? { session } : {}) };
  return { state: withItems(state, repo, items.with(index, marked)), item: view(marked) };
}

/**
 * The items of a "next" answer put on the agenda as given to `session`: one the judge named by
 * number is marked, anything else is added. Each comes back with its agenda number.
 */
export function giveItems(
  state: StrategyState,
  repo: string,
  items: ReadonlyArray<NextItem>,
  options: { readonly at: string; readonly session: string },
): { readonly state: StrategyState; readonly items: ReadonlyArray<NextItem> } {
  let next = state;
  const given = items.map((item): NextItem => {
    let known: AgendaItem | undefined;
    if (item.agendaId) {
      const marked = markItem(next, repo, String(item.agendaId), "given", options.session);
      next = marked.state;
      known = marked.item ?? undefined;
    }
    if (known === undefined) {
      next = addItems(next, repo, [item.task], { ...options, status: "given" }).state;
      known = agendaItems(next, repo).find((listed) => norm(listed.task) === norm(item.task));
    }
    return known?.id ? { ...item, id: known.id } : item;
  });
  return { state: next, items: given };
}

export interface TareAgendaOptions {
  /** The Claude Code config directory, as `TareLibrary` takes it. */
  readonly claudeHome: string;
}

export class TareAgenda extends Context.Service<
  TareAgenda,
  {
    readonly items: (repo: string) => Effect.Effect<ReadonlyArray<AgendaItem>, TareAgendaError>;
    readonly add: (
      repo: string,
      tasks: ReadonlyArray<string>,
      options?: AddOptions,
    ) => Effect.Effect<ReadonlyArray<AgendaItem>, TareAgendaError>;
    readonly mark: (
      repo: string,
      ref: string,
      status: AgendaStatus,
      session?: string,
    ) => Effect.Effect<AgendaItem | null, TareAgendaError>;
    readonly give: (
      repo: string,
      items: ReadonlyArray<NextItem>,
      session: string,
    ) => Effect.Effect<ReadonlyArray<NextItem>, TareAgendaError>;
  }
>()("@t3tools/tare-supervisor/agenda/TareAgenda") {}

export const make = Effect.fn("TareAgenda.make")(function* (options: TareAgendaOptions) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(options.claudeHome, "swarm");
  const file = path.join(dir, "strategy.json");
  const writes = yield* Semaphore.make(1);

  const readText = fs.readFileString(file).pipe(
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed(null) : Effect.fail(error),
    }),
  );

  // The Python rewrites this file in place, so a read can find it empty or cut short. Taking that
  // for an empty state would write the agenda back without anything else the file held, so it is
  // read again first. A file that stays unreadable is started over, as the Python does.
  const read = Effect.gen(function* () {
    for (let attempt = 1; attempt < TORN_READS; attempt++) {
      const text = yield* readText;
      const state = text === null ? {} : stateIn(text);
      if (state !== null) return state;
    }
    return parseStrategyState(yield* readText);
  });

  const update = Effect.fn("TareAgenda.update")(
    function* <A>(
      _operation: string,
      change: (
        state: StrategyState,
        at: string,
      ) => { readonly state: StrategyState; readonly result: A },
    ) {
      const at = utcIsoSeconds(yield* Clock.currentTimeMillis);
      const before = yield* read;
      const { state, result } = change(before, at);
      if (state !== before) {
        yield* fs.makeDirectory(dir, { recursive: true });
        const scratch = `${file}.tare3.tmp`;
        yield* fs.writeFileString(scratch, renderStrategyState(state));
        yield* fs.rename(scratch, file);
      }
      return result;
    },
    (effect, operation) =>
      effect.pipe(
        writes.withPermits(1),
        Effect.mapError((cause) => new TareAgendaError({ operation, cause })),
      ),
  );

  const items = Effect.fn("TareAgenda.items")(
    function* (repo: string) {
      return agendaItems(yield* read, repo);
    },
    Effect.mapError((cause) => new TareAgendaError({ operation: "read", cause })),
  );

  const add = Effect.fn("TareAgenda.add")(function* (
    repo: string,
    tasks: ReadonlyArray<string>,
    options: AddOptions = {},
  ) {
    return yield* update("add to", (before, at) => {
      const { state, added } = addItems(before, repo, tasks, { ...options, at });
      return { state, result: added };
    });
  });

  const mark = Effect.fn("TareAgenda.mark")(function* (
    repo: string,
    ref: string,
    status: AgendaStatus,
    session = "",
  ) {
    return yield* update("mark", (before) => {
      const { state, item } = markItem(before, repo, ref, status, session);
      return { state, result: item };
    });
  });

  const give = Effect.fn("TareAgenda.give")(function* (
    repo: string,
    handed: ReadonlyArray<NextItem>,
    session: string,
  ) {
    return yield* update("hand out from", (before, at) => {
      const { state, items: result } = giveItems(before, repo, handed, { at, session });
      return { state, result };
    });
  });

  return TareAgenda.of({ items, add, mark, give });
});

export const layer = (options: TareAgendaOptions) => Layer.effect(TareAgenda, make(options));
