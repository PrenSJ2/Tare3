/**
 * Which capabilities Claude Code's transcripts show in use (`mine.py`). `usage` and the
 * `invocation` and `edit` events are a cache rebuilt on every run. Unlike the Python, a subagent's
 * transcript counts toward its session and project, and an invocation's payload has `session`.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { compareParts, isRecord, jsonAscii } from "./python.ts";
import * as Store from "./store.ts";
import { CapabilityScanError, walk } from "./walk.ts";

/** The first line of the prompt `tag.ts` sends. Tagging imports it so the two cannot drift. */
export const TAG_PROMPT_SIGNATURE =
  "You are tagging a single Claude Code capability for a local search index.";

/**
 * The first line of every prompt tare sends to a model. A transcript opening with one, with no
 * tool call in it, is tare's own question and not the developer's work.
 */
export const OWN_PROMPT_SIGNATURES: ReadonlyArray<string> = [
  TAG_PROMPT_SIGNATURE,
  "You are extracting a durable engineering finding for a local knowledge base.",
  "You are routing one prompt to the project it belongs to on this machine.",
  "You are deciding whether a new prompt continues a live Claude Code session.",
];

const AGENT_TOOLS = new Set(["Agent", "Task"]);
const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

export interface MineResult {
  readonly transcripts: number;
  readonly invocations: number;
  /** Distinct names that matched nothing installed; built-in agent types are expected here. */
  readonly unmatched: number;
  readonly unmatchedNames: ReadonlyArray<string>;
  readonly malformed: number;
  readonly unreadable: number;
  /** Transcripts left out as tare's own model calls. */
  readonly excluded: number;
}

interface Invocation {
  readonly kind: "skill" | "agent";
  readonly name: string;
  readonly ts: string;
}

interface Edit {
  readonly file: string;
  readonly tool: string;
  readonly ts: string;
}

interface Transcript {
  malformed: number;
  ownPrompt: boolean;
  toolUse: boolean;
  readonly invocations: Invocation[];
  readonly edits: Edit[];
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

const messageContent = (entry: Record<string, unknown>) =>
  isRecord(entry.message) ? entry.message.content : undefined;

/** `mine._user_text`: typed input is a string, a turn with tool results a list of blocks. */
const userText = (entry: Record<string, unknown>) => {
  const content = messageContent(entry);
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => isRecord(block) && block.type === "text")
    .map((block) => text(block.text))
    .join("\n");
};

function readLine(into: Transcript, line: string, signatures: ReadonlyArray<string>) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let entry: unknown;
  try {
    entry = JSON.parse(trimmed);
  } catch {
    into.malformed += 1;
    return;
  }
  if (!isRecord(entry)) return;
  if (entry.type === "user") {
    const said = userText(entry).trim();
    if (signatures.some((signature) => said.startsWith(signature))) into.ownPrompt = true;
    return;
  }
  const content = messageContent(entry);
  if (entry.type !== "assistant" || !Array.isArray(content)) return;
  const ts = text(entry.timestamp);
  for (const block of content) {
    if (!isRecord(block) || block.type !== "tool_use") continue;
    into.toolUse = true;
    const input = block.input;
    if (!isRecord(input)) continue;
    const tool = text(block.name);
    if (tool === "Skill") {
      const name = text(input.skill);
      if (name) into.invocations.push({ kind: "skill", name, ts });
    } else if (AGENT_TOOLS.has(tool)) {
      const name = text(input.subagent_type);
      if (name) into.invocations.push({ kind: "agent", name, ts });
    } else if (EDIT_TOOLS.has(tool)) {
      const file = text(input.file_path) || text(input.notebook_path);
      if (file) into.edits.push({ file, tool, ts });
    }
  }
}

/**
 * `mine._fs_name`: the capability a path sits in, by its folder or file name and not its
 * declared name, so an edit made before a move into the vault still finds its node.
 */
const fsName = (file: string) => {
  const parts = file.split("/").filter(Boolean);
  for (let index = parts.length - 2; index >= 0; index--) {
    if (parts[index] === "skills" || parts[index] === "agents") {
      const leaf = parts[index + 1]!;
      return leaf.endsWith(".md") ? leaf.slice(0, -3) : leaf;
    }
  }
  return null;
};

/**
 * `mine._installed_names`. A plugin skill is invoked as `<plugin>:<name>`; that form is taken
 * first, and the bare name goes to whichever row holds it first, so a user's own skill keeps it.
 * Skills and agents are separate so one never answers for the other.
 */
function installedNames(db: Store.Store) {
  const skills = new Map<string, string>();
  const agents = new Map<string, string>();
  const rows = db.prepare("SELECT id, kind, name, provider_plugin FROM nodes").all();
  for (const row of rows) {
    if (row.kind === "skill" && row.provider_plugin) {
      skills.set(`${String(row.provider_plugin)}:${String(row.name)}`, String(row.id));
    }
  }
  for (const row of rows) {
    const target = row.kind === "skill" ? skills : row.kind === "agent" ? agents : null;
    const name = String(row.name);
    if (target && !target.has(name)) target.set(name, String(row.id));
  }
  return { skills, agents };
}

/** `mine._edit_targets`: a filesystem name two nodes share is dropped, not guessed at. */
function editTargets(db: Store.Store) {
  const seen = new Map<string, Set<string>>();
  for (const row of db.prepare("SELECT id, path FROM nodes WHERE path IS NOT NULL").all()) {
    const name = fsName(String(row.path));
    if (!name) continue;
    const ids = seen.get(name) ?? new Set<string>();
    seen.set(name, ids.add(String(row.id)));
  }
  const targets = new Map<string, string>();
  for (const [name, ids] of seen) {
    const [only] = ids;
    if (ids.size === 1 && only !== undefined) targets.set(name, only);
  }
  return targets;
}

/**
 * The project and session a transcript belongs to: `<project>/<session>.jsonl`, or for a
 * subagent `<project>/<session>/subagents/<agent>.jsonl`.
 */
const placeOf = (parts: ReadonlyArray<string>, corpusName: string) => {
  const file = parts.at(-1) ?? "";
  const stem = file.endsWith(".jsonl") ? file.slice(0, -".jsonl".length) : file;
  const subagents = parts.indexOf("subagents");
  return {
    project: parts.length > 1 ? parts[0]! : corpusName,
    session: subagents >= 2 ? parts[subagents - 1]! : stem,
  };
};

export const mine = Effect.fn("TareCapabilities.mine")(function* (
  db: Store.Store,
  home: string,
  options?: { readonly ownPromptSignatures?: ReadonlyArray<string> },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const signatures = options?.ownPromptSignatures ?? OWN_PROMPT_SIGNATURES;
  const corpus = path.join(home, "projects");
  const names = yield* Store.attempt("mine", () => ({
    ...installedNames(db),
    edits: editTargets(db),
  }));
  // Only a missing folder is an empty corpus. Any other failure stops the run: carrying on
  // would replace every use count with nothing, and unused is what gets shelved.
  const listed = yield* walk(corpus, (name) => name.endsWith(".jsonl")).pipe(
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed<string[][]>([])
          : Effect.fail(new CapabilityScanError({ path: corpus, cause })),
    }),
  );
  const transcripts = listed.toSorted(compareParts);

  let invocations = 0;
  let malformed = 0;
  let unreadable = 0;
  let excluded = 0;
  const unmatched = new Set<string>();
  const usage = new Map<string, { invocations: number; sessions: Set<string>; lastUsed: string }>();
  const invocationRows: Array<readonly [ts: string, nodeId: string, payload: string]> = [];
  const editRows: Array<readonly [ts: string, nodeId: string, payload: string]> = [];

  // One transcript at a time, as a stream: the folder holds gigabytes and the server stays up.
  for (const parts of transcripts) {
    const transcript: Transcript = {
      malformed: 0,
      ownPrompt: false,
      toolUse: false,
      invocations: [],
      edits: [],
    };
    const read = yield* fs.stream(path.join(corpus, ...parts)).pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => Effect.sync(() => readLine(transcript, line, signatures))),
      Effect.as(true),
      // A live session is writing these; one can vanish between the listing and the read.
      Effect.orElseSucceed(() => false),
    );
    if (!read) {
      unreadable += 1;
      continue;
    }
    malformed += transcript.malformed;
    if (transcript.ownPrompt && !transcript.toolUse) {
      excluded += 1;
      continue;
    }
    const { project, session } = placeOf(parts, path.basename(corpus));
    for (const { kind, name, ts } of transcript.invocations) {
      invocations += 1;
      const nodeId = (kind === "skill" ? names.skills : names.agents).get(name);
      if (nodeId === undefined) {
        unmatched.add(name);
        continue;
      }
      const used = usage.get(nodeId) ?? { invocations: 0, sessions: new Set(), lastUsed: "" };
      usage.set(nodeId, used);
      used.invocations += 1;
      used.sessions.add(`${project}/${session}`);
      if (ts > used.lastUsed) used.lastUsed = ts;
      invocationRows.push([ts, nodeId, jsonAscii({ name, project, session })]);
    }
    for (const { file, tool, ts } of transcript.edits) {
      const target = fsName(file);
      const nodeId = target ? names.edits.get(target) : undefined;
      if (nodeId === undefined) continue;
      editRows.push([ts, nodeId, jsonAscii({ tool, project, file, session })]);
    }
  }

  yield* Store.attempt("mine", () =>
    Store.transaction(db, () => {
      db.exec("DELETE FROM usage");
      db.exec("DELETE FROM events WHERE kind = 'invocation'");
      db.exec("DELETE FROM events WHERE kind = 'edit'");
      // No row for a capability nothing invoked: downstream reads a missing row as "never".
      const insertUsage = db.prepare(
        "INSERT INTO usage (node_id, invocations, sessions, last_used) VALUES (?, ?, ?, ?)",
      );
      for (const [nodeId, used] of usage) {
        insertUsage.run(nodeId, used.invocations, used.sessions.size, used.lastUsed || null);
      }
      const insertEvent = db.prepare(
        "INSERT INTO events (ts, kind, node_id, payload) VALUES (?, ?, ?, ?)",
      );
      for (const [ts, nodeId, payload] of invocationRows) {
        insertEvent.run(ts, "invocation", nodeId, payload);
      }
      for (const [ts, nodeId, payload] of editRows) insertEvent.run(ts, "edit", nodeId, payload);
    }),
  );

  return {
    transcripts: transcripts.length,
    invocations,
    unmatched: unmatched.size,
    unmatchedNames: [...unmatched].toSorted(),
    malformed,
    unreadable,
    excluded,
  } satisfies MineResult;
});
