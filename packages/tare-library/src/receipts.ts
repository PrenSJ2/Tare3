/**
 * What a saved claim rests on, and whether that has moved since (the Python's `receipts.py`).
 * Git is asked with a two second cap and any failure reads as "nothing known": this runs before a
 * prompt is sent, where a git error may cost a hint and never the prompt.
 */
import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";

import * as Format from "./format.ts";

const GIT_TIMEOUT = Duration.seconds(2);

// Python's `\w` and `\d` are Unicode-aware; JavaScript's are ASCII.
const W = String.raw`\p{L}\p{N}_`;
const D = String.raw`\p{Nd}`;
const EXT =
  "(?:py|pyi|ts|tsx|js|jsx|mjs|swift|rs|go|java|kt|rb|sh|zsh|json|ya?ml|toml|md|plist|html|css|sql|c|h|m|mm)";
const PATH = new RegExp(
  String.raw`(?<![${W}/.~-])((?:[${W}.@-]+/)+[${W}.@-]+\.${EXT}|[${W}-]+(?:\.[${W}-]+)*\.${EXT})(?![${W}/])`,
  "gu",
);
const NUMBER = new RegExp(
  String.raw`(?<![${W}.#])(${D}{1,3}(?:,${D}{3})+|${D}+\.${D}+|${D}{2,})(?![${W}])`,
  "gu",
);
const CODE = /`([^`\n]{2,80})`/gu;

const groups = (pattern: RegExp, text: string) =>
  Array.from(text.matchAll(pattern), (match) => match[1] ?? "");

const digits = (text: string) => text.replace(/[,_]/g, "");

/** Python's `text[:count]`, which counts code points. */
export const cut = (text: string, count: number) =>
  text.length <= count ? text : Array.from(text).slice(0, count).join("");

/** The file paths `text` names, in order, once each. */
export const claimPaths = (text: string) => [...new Set(groups(PATH, text))];

/** What `unsupported` says of a claim filed with no excerpt at all. */
export const NO_EVIDENCE = "no evidence quoted";

/**
 * `receipts.unsupported`: the checkable parts of `text` its excerpt does not back. A number must
 * be in the excerpt (`4,000` and `4000` are the same), `code` must be in it verbatim, and a path
 * must be in it or among `existing`. A prompt to look, never a verdict.
 */
export function unsupported(
  text: string,
  excerpt: string,
  existing: ReadonlySet<string> = new Set(),
): string[] {
  const flat = Format.collapse(excerpt);
  if (!flat) return [NO_EVIDENCE];
  const numbers = new Set(groups(NUMBER, flat).map(digits));
  const out = new Set<string>();
  const spans = groups(CODE, text);
  for (const code of spans) if (!flat.includes(code)) out.add(`\`${code}\``);
  const inCode = spans.join(" ");
  for (const path of groups(PATH, text)) {
    if (!flat.includes(path) && !existing.has(path)) out.add(path);
  }
  for (const number of groups(NUMBER, text.replace(CODE, " "))) {
    if (!numbers.has(digits(number)) && !inCode.includes(number)) out.add(number);
  }
  return [...out];
}

export interface PinStore {
  readonly readPins: Effect.Effect<Record<string, unknown>>;
  readonly updatePins: (
    change: (pins: Record<string, unknown>) => void,
  ) => Effect.Effect<void, PlatformError.PlatformError>;
}

const pinnedFiles = (entry: unknown): Record<string, unknown> | null => {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
  const files = (entry as { readonly files?: unknown }).files;
  return files !== null && typeof files === "object" && !Array.isArray(files)
    ? (files as Record<string, unknown>)
    : {};
};

export const make = Effect.fn("TareReceipts.make")(function* (pins: PinStore) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const digest = yield* Digest.Digest;

  /** `receipts.evidence_hash`: a short hash of the excerpt, so a later edit to it shows. */
  const evidenceHash = Effect.fn("TareReceipts.evidenceHash")(function* (excerpt: string) {
    const flat = Format.collapse(excerpt);
    if (!flat) return "";
    return (yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(flat))).slice(0, 16);
  });

  const git = Effect.fn("TareReceipts.git")(
    function* (root: string, args: ReadonlyArray<string>) {
      const handle = yield* spawner.spawn(
        ChildProcess.make("git", ["-C", root, ...args], { stdin: "ignore", stderr: "ignore" }),
      );
      const [stdout, exitCode] = yield* Effect.all(
        [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
        { concurrency: 2 },
      );
      return Number(exitCode) === 0 ? Option.some(stdout) : Option.none<string>();
    },
    Effect.scoped,
    Effect.timeoutOption(GIT_TIMEOUT),
    Effect.map(Option.flatten),
    Effect.orElseSucceed(() => Option.none<string>()),
  );

  const gitLine = (root: string, args: ReadonlyArray<string>) =>
    git(root, args).pipe(
      Effect.map((out) => Option.match(out, { onNone: () => "", onSome: (text) => text.trim() })),
    );

  const repoRoot = Effect.fn("TareReceipts.repoRoot")(function* (cwd: string | null) {
    if (!cwd) return null;
    return (yield* gitLine(cwd, ["rev-parse", "--show-toplevel"])) || null;
  });

  const head = (root: string) => gitLine(root, ["rev-parse", "--short=12", "HEAD"]);

  /**
   * The project a repository's entries are filed under: the main repository's folder, so a
   * worktree shares its repository's memory (`work.place(root).project`).
   */
  const projectName = Effect.fn("TareReceipts.projectName")(function* (root: string) {
    const common = yield* gitLine(root, [
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ]);
    if (!common) return path.basename(root);
    return path.basename(path.basename(common) === ".git" ? path.dirname(common) : common);
  });

  /**
   * The main checkout's top folder, where a worktree's repository keeps what it shares; null for
   * a folder outside a repository, and for a bare one, which has no checkout to write into.
   */
  const mainRoot = Effect.fn("TareReceipts.mainRoot")(function* (cwd: string | null) {
    if (!cwd) return null;
    const common = yield* gitLine(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    return common && path.basename(common) === ".git" ? path.dirname(common) : null;
  });

  const isFile = (file: string) =>
    fs.stat(file).pipe(
      Effect.map((info) => info.type === "File"),
      Effect.orElseSucceed(() => false),
    );

  /** `receipts.mentioned_files`: paths `text` names that are files in the repository. */
  const mentionedFiles = Effect.fn("TareReceipts.mentionedFiles")(function* (
    text: string,
    root: string,
  ) {
    const seen: string[] = [];
    for (const file of claimPaths(text)) {
      if (yield* isFile(path.join(root, file))) seen.push(file);
    }
    return seen;
  });

  /** `receipts.blobs`: each file's blob at HEAD, `""` for one HEAD does not have. */
  const blobs = Effect.fn("TareReceipts.blobs")(function* (
    root: string,
    files: ReadonlyArray<string>,
  ) {
    if (files.length === 0) return {};
    const out = Option.getOrElse(yield* git(root, ["ls-tree", "HEAD", "--", ...files]), () => "");
    const found = new Map<string, string>();
    for (const line of out.split("\n")) {
      const tab = line.indexOf("\t");
      const parts = (tab === -1 ? line : line.slice(0, tab)).split(/\s+/).filter(Boolean);
      if (parts.length === 3) found.set(tab === -1 ? "" : line.slice(tab + 1), parts[2] ?? "");
    }
    return Object.fromEntries(files.map((file) => [file, found.get(file) ?? ""]));
  });

  const unsupportedIn = Effect.fn("TareReceipts.unsupportedIn")(function* (
    text: string,
    excerpt: string,
    root: string | null,
  ) {
    const existing = new Set<string>();
    if (root !== null) {
      for (const file of claimPaths(text)) {
        if (yield* fs.exists(path.join(root, file)).pipe(Effect.orElseSucceed(() => false))) {
          existing.add(file);
        }
      }
    }
    return unsupported(text, excerpt, existing);
  });

  /** `receipts.pin`: record what `name` rests on, `{relative path: blob}`. */
  const pin = Effect.fn("TareReceipts.pin")(function* (
    name: string,
    files: Readonly<Record<string, string>>,
    commit: string,
  ) {
    const held = Object.fromEntries(Object.entries(files).filter(([, blob]) => blob));
    if (!name || Object.keys(held).length === 0) return;
    const at = Format.utcIsoSeconds(yield* Clock.currentTimeMillis);
    yield* pins.updatePins((all) => {
      all[name] = { files: held, commit, at };
    });
  });

  /**
   * `receipts.changed`: the files `name` rests on that differ at HEAD from its pin. An entry with
   * no pin yet is pinned now and reported unchanged: from here on, a change shows.
   */
  const changed = Effect.fn("TareReceipts.changed")(function* (
    name: string,
    body: string,
    root: string | null,
  ) {
    if (root === null) return [];
    const was = pinnedFiles((yield* pins.readPins)[name]);
    if (was === null) {
      const files = yield* mentionedFiles(body, root);
      if (files.length > 0) {
        yield* pin(name, yield* blobs(root, files), yield* head(root)).pipe(Effect.ignore);
      }
      return [];
    }
    const names = Object.keys(was);
    if (names.length === 0) return [];
    const now: Readonly<Record<string, string>> = yield* blobs(root, names);
    return names.filter((file) => now[file] !== was[file]);
  });

  /** `receipts.stale_note`: one line to put in front of an injected entry, or `""`. */
  const staleNote = Effect.fn("TareReceipts.staleNote")(function* (input: {
    readonly name: string;
    readonly body: string;
    readonly links: ReadonlyArray<string>;
    readonly root: string | null;
    readonly bodies?: ReadonlyMap<string, string>;
  }) {
    if (input.root === null) return "";
    const moved = yield* changed(input.name, input.body, input.root);
    if (moved.length > 0) {
      const shown = moved.slice(0, 3).join(", ") + (moved.length > 3 ? " and more" : "");
      const verb = moved.length === 1 ? "has" : "have";
      return `(MAY BE OUT OF DATE: ${shown} ${verb} changed since this was saved -- check it still holds)`;
    }
    for (const link of input.links) {
      const linked = link === input.name ? undefined : input.bodies?.get(link);
      if (linked !== undefined && (yield* changed(link, linked, input.root)).length > 0) {
        return `(MAY BE OUT OF DATE: it builds on [[${link}]], whose files have changed since -- check it still holds)`;
      }
    }
    return "";
  });

  return {
    evidenceHash,
    repoRoot,
    head,
    projectName,
    mainRoot,
    mentionedFiles,
    blobs,
    unsupportedIn,
    pin,
    changed,
    staleNote,
  };
});
