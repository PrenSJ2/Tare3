/**
 * A project's findings, kept in its repository as well: `<main checkout>/.tare/memory/<name>.md`
 * holds the same bytes as the brain's file, so the knowledge travels with the code. The brain
 * stays the store everything reads; this only keeps the two in step, when asked.
 */
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as Format from "./format.ts";
import type * as MemoryCache from "./memoryCache.ts";

/** A name that is a file name and nothing else, so a repository cannot name another folder. */
const SAFE_NAME = /^[a-z0-9][a-z0-9._-]*$/i;

interface Copy {
  readonly text: string;
  readonly hash: string;
}

export type RepoMemoryStep =
  | { readonly do: "write"; readonly name: string; readonly copy: Copy }
  | { readonly do: "import"; readonly name: string; readonly copy: Copy }
  | { readonly do: "remove"; readonly name: string };

const live = (item: Format.Finding) => item.status !== "archived" && !item.supersededBy;

/** A finding saved for this one project and nothing else: the only kind a repository holds. */
export const belongsIn = (item: Format.Finding, project: string) =>
  live(item) &&
  item.scope === "project" &&
  item.projects.length === 1 &&
  item.projects[0] === project;

const importable = (name: string, text: string, project: string) => {
  const item = Format.parseFinding(name, text);
  return item !== null && item.name === name && belongsIn(item, project);
};

/**
 * What brings one repository's folder and the brain into step.
 *
 * The brain wins, with two exceptions that let a pulled commit in: a file the brain has never
 * held is taken in, and a file that changed while the brain's copy did not replaces it. `seen` is
 * the hash each name had when the two last agreed, which is how "did not change" is known.
 */
export function planRepoMemory(input: {
  readonly project: string;
  readonly wanted: ReadonlyMap<string, Copy>;
  readonly inRepo: ReadonlyMap<string, Copy>;
  /** Every finding the brain holds, whatever its state. */
  readonly inBrain: ReadonlySet<string>;
  readonly seen: Readonly<Record<string, string>>;
}): { readonly steps: ReadonlyArray<RepoMemoryStep>; readonly seen: Record<string, string> } {
  const steps: RepoMemoryStep[] = [];
  const seen: Record<string, string> = {};
  for (const name of new Set([...input.wanted.keys(), ...input.inRepo.keys()])) {
    const ours = input.wanted.get(name);
    const theirs = input.inRepo.get(name);
    const before = input.seen[name];
    const takeTheirs = theirs !== undefined && importable(name, theirs.text, input.project);
    if (ours !== undefined) {
      if (theirs !== undefined && theirs.hash !== ours.hash && before === ours.hash && takeTheirs) {
        steps.push({ do: "import", name, copy: theirs });
        seen[name] = theirs.hash;
      } else {
        if (theirs?.hash !== ours.hash) steps.push({ do: "write", name, copy: ours });
        seen[name] = ours.hash;
      }
    } else if (theirs !== undefined) {
      if (before !== undefined) {
        // It was put here from the brain, which has since archived, replaced or re-scoped it.
        steps.push({ do: "remove", name });
      } else if (!input.inBrain.has(name) && takeTheirs) {
        steps.push({ do: "import", name, copy: theirs });
        seen[name] = theirs.hash;
      }
    }
  }
  return { steps, seen };
}

export const make = Effect.fn("TareRepoMemory.make")(function* (deps: {
  readonly tareDir: string;
  readonly findingsDir: string;
  readonly load: Effect.Effect<{
    readonly findings: ReadonlyArray<MemoryCache.Loaded<Format.Finding>>;
  }>;
  readonly mainRoot: (cwd: string | null) => Effect.Effect<string | null>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const turn = yield* Semaphore.make(1);
  const seenPath = path.join(deps.tareDir, "repo-memory.json");
  const mains = new Map<string, string>();
  const copies = new Map<string, { readonly stamp: string; readonly copy: Copy }>();
  let kept: ReadonlyMap<string, string> = new Map();

  const folderOf = (root: string) => path.join(root, ".tare", "memory");

  const mainOf = Effect.fn("TareRepoMemory.mainOf")(function* (workspace: string) {
    const known = mains.get(workspace);
    if (known !== undefined) return known;
    const root = yield* deps.mainRoot(workspace);
    // Only a hit is kept: a folder can become a repository later.
    if (root !== null) mains.set(workspace, root);
    return root;
  });

  /** A file's text and hash, read again only when its time or size moved. */
  const copyOf = Effect.fn("TareRepoMemory.copyOf")(function* (file: string) {
    const info = yield* fs.stat(file).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") return null;
    const stamp = `${Option.match(info.value.mtime, { onNone: () => 0, onSome: (at) => at.getTime() })}:${info.value.size}`;
    const held = copies.get(file);
    if (held?.stamp === stamp) return held.copy;
    const text = yield* fs.readFileString(file).pipe(Effect.option);
    if (Option.isNone(text)) return null;
    const hash = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text.value));
    const copy = { text: text.value, hash };
    copies.set(file, { stamp, copy });
    return copy;
  });

  const place = Effect.fn("TareRepoMemory.place")(function* (file: string, text: string) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    const scratch = `${file}.${(yield* random.uuidV4()).slice(0, 8)}.tmp`;
    yield* fs.writeFileString(scratch, text);
    yield* fs.rename(scratch, file);
  });

  const readSeen = fs.readFileString(seenPath).pipe(
    Effect.map((text) => Format.parseJsonObject(text) ?? {}),
    Effect.orElseSucceed((): Record<string, unknown> => ({})),
    Effect.map((all) => {
      const out: Record<string, Record<string, string>> = {};
      for (const [root, names] of Object.entries(all)) {
        if (names === null || typeof names !== "object" || Array.isArray(names)) continue;
        out[root] = Object.fromEntries(
          Object.entries(names).filter(
            (pair): pair is [string, string] => typeof pair[1] === "string",
          ),
        );
      }
      return out;
    }),
  );

  const syncOne = Effect.fn("TareRepoMemory.syncOne")(function* (
    root: string,
    findings: ReadonlyArray<MemoryCache.Loaded<Format.Finding>>,
    before: Readonly<Record<string, string>>,
  ) {
    const project = path.basename(root);
    const folder = folderOf(root);
    const wanted = new Map<string, Copy>();
    for (const loaded of findings) {
      if (!belongsIn(loaded.item, project) || !SAFE_NAME.test(loaded.stem)) continue;
      const copy = yield* copyOf(loaded.path);
      if (copy !== null) wanted.set(loaded.stem, copy);
    }
    const names = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => [] as string[]));
    const inRepo = new Map<string, Copy>();
    for (const file of names) {
      const name = file.endsWith(".md") ? file.slice(0, -3) : "";
      if (!SAFE_NAME.test(name)) continue;
      const copy = yield* copyOf(path.join(folder, file));
      if (copy !== null) inRepo.set(name, copy);
    }
    const inBrain = new Set(findings.map((loaded) => loaded.stem));
    const plan = planRepoMemory({ project, wanted, inRepo, inBrain, seen: before });
    for (const step of plan.steps) {
      const theirs = path.join(folder, `${step.name}.md`);
      const ours = path.join(deps.findingsDir, `${step.name}.md`);
      if (step.do === "write") yield* place(theirs, step.copy.text);
      else if (step.do === "import") yield* place(ours, step.copy.text);
      else if (!inBrain.has(step.name) && (yield* fs.exists(ours))) {
        // The brain's file is there but could not be read just now, as when it is half written:
        // that is not a decision to drop it.
        plan.seen[step.name] = before[step.name]!;
      } else yield* fs.remove(theirs);
    }
    return plan.seen;
  });

  /**
   * Bring every repository behind `workspaces` into step with the brain, and say which entries a
   * repository now holds (name to its folder). A repository that cannot be written is skipped
   * and tried again next time.
   */
  const sync = Effect.fn("TareRepoMemory.sync")(
    function* (workspaces: ReadonlyArray<string>) {
      const roots = new Set<string>();
      for (const workspace of new Set(workspaces)) {
        const root = yield* mainOf(workspace);
        if (root !== null) roots.add(root);
      }
      // A brain that cannot be listed says nothing about what it holds, so nothing is removed.
      if (!(yield* fs.exists(deps.findingsDir))) return kept;
      const { findings } = yield* deps.load;
      const before = yield* readSeen;
      const after: Record<string, Record<string, string>> = { ...before };
      const holds = new Map<string, string>();
      for (const root of roots) {
        const seen = yield* syncOne(root, findings, before[root] ?? {}).pipe(
          Effect.orElseSucceed(() => before[root] ?? {}),
        );
        if (Object.keys(seen).length > 0) after[root] = seen;
        else delete after[root];
        for (const name of Object.keys(seen)) holds.set(name, folderOf(root));
      }
      if (Format.pythonJsonIndented(after) !== Format.pythonJsonIndented(before)) {
        yield* place(seenPath, Format.pythonJsonIndented(after)).pipe(Effect.ignore);
      }
      kept = holds;
      return holds;
    },
    Effect.orElseSucceed(() => kept),
    turn.withPermits(1),
  );

  return {
    sync,
    /** What the last `sync` found each repository holding, without looking again. */
    kept: Effect.sync(() => kept),
  };
});
