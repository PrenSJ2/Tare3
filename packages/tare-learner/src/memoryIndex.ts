/**
 * A Claude Code memory folder's `MEMORY.md` (`reflect._index_add`, `repair_index`). A memory file
 * the index does not list is never loaded, and a line whose file is gone is noise.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { listDirectory, readIfPresent } from "./state.ts";
import { head, SPACE, splitLines, strip, stripNewlines, title } from "./text.ts";

const INDEX_LINES_SHOWN = 80;
const LINK = new RegExp(String.raw`\]\(([^)${SPACE}]+\.md)\)`);
// Python's `^` and `.` know one line break, `\n`; JavaScript's `m` flag and `.` know four.
export const DESCRIPTION = new RegExp(String.raw`(?<![^\n])description:[${SPACE}]*([^\n]+)`);
const FRONT = /^---\n([\s\S]*?)\n---/;

const indexPath = Effect.fn("TareLearner.indexPath")(function* (folder: string) {
  return (yield* Path.Path).join(folder, "MEMORY.md");
});

const indexLine = (name: string, description: string) =>
  // oxlint-disable-next-line t3code/no-em-dash-copy -- Claude Code's own index line format.
  `- [${title(name)}](${name}.md) — ${description}`;

/** `reflect._description`: the frontmatter's description, else the body's first line. */
export const descriptionOf = (content: string) => {
  const front = FRONT.exec(content);
  const found = front ? DESCRIPTION.exec(front[1] ?? "") : null;
  if (found) return head(strip(found[1] ?? ""), 200);
  return head(splitLines(strip(content.replace(FRONT, "")))[0] ?? "", 200);
};

/** What the reflect prompt shows as already remembered: the index's last list lines. */
export const indexLines = Effect.fn("TareLearner.indexLines")(function* (folder: string) {
  const content = yield* readIfPresent(yield* indexPath(folder)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const lines = splitLines(Option.getOrElse(content, () => "")).filter((line) =>
    strip(line).startsWith("-"),
  );
  return lines.slice(-INDEX_LINES_SHOWN).join("\n") || "(nothing yet)";
});

export const indexAdd = Effect.fn("TareLearner.indexAdd")(function* (
  folder: string,
  name: string,
  description: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const index = yield* indexPath(folder);
  const content = Option.getOrElse(yield* readIfPresent(index), () => "");
  if (content.includes(`(${name}.md)`)) return;
  const kept = strip(content) ? `${stripNewlines(content)}\n` : "";
  yield* fs.writeFileString(index, `${kept}${indexLine(name, description)}\n`);
});

/** List the memory files the index misses and drop the lines whose file is gone. */
export const repairIndex = Effect.fn("TareLearner.repairIndex")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const index = yield* indexPath(folder);
  const files = (yield* listDirectory(folder)).filter(
    (name) => name.endsWith(".md") && name !== "MEMORY.md",
  );
  const lines = splitLines(Option.getOrElse(yield* readIfPresent(index), () => ""));
  if (!files.length && !lines.length) return 0;
  const kept: string[] = [];
  const linked = new Set<string>();
  let changed = 0;
  for (const line of lines) {
    const target = LINK.exec(line)?.[1];
    if (target && !target.includes("/") && !files.includes(target)) {
      changed++;
      continue;
    }
    if (target) linked.add(target);
    kept.push(line);
  }
  for (const name of files) {
    if (linked.has(name)) continue;
    const content = yield* fs
      .readFileString(path.join(folder, name))
      .pipe(Effect.orElseSucceed(() => ""));
    kept.push(indexLine(name.slice(0, -3), descriptionOf(content)));
    changed++;
  }
  if (changed) yield* fs.writeFileString(index, `${stripNewlines(kept.join("\n"))}\n`);
  return changed;
});

/** `reflect.repair_indexes`: every project's memory folder. */
export const repairIndexes = Effect.fn("TareLearner.repairIndexes")(function* (claudeHome: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = path.join(claudeHome, "projects");
  let changed = 0;
  for (const project of yield* listDirectory(projects)) {
    const folder = path.join(projects, project, "memory");
    const info = yield* fs.stat(folder).pipe(Effect.option);
    if (Option.isSome(info) && info.value.type === "Directory")
      changed += yield* repairIndex(folder);
  }
  return changed;
});
