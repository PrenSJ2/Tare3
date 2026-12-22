/**
 * The projects Claude Code has a record of (`swarm.router.projects`): one per folder under
 * `<home>/projects`, most recently active first. The path is read from the transcripts, since a
 * folder's name cannot be turned back into one.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import type { LearnerProject } from "./ports.ts";
import { listDirectory } from "./state.ts";
import { sessionCwds } from "./transcript.ts";

/** How many of a folder's newest transcripts are opened to find where it ran. */
const TRANSCRIPTS_READ = 3;

/** Claude Code's folder name for a working directory. */
const folderNameOf = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, "-");

export const transcriptProjects = Effect.fn("TareLearner.transcriptProjects")(function* (input: {
  readonly claudeHome: string;
  /** Folders last written before this are left out unread. */
  readonly sinceMs: number;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(input.claudeHome, "projects");
  const projects: LearnerProject[] = [];
  for (const folderName of yield* listDirectory(root)) {
    const transcripts: Array<{ readonly file: string; readonly mtimeMs: number }> = [];
    for (const name of yield* listDirectory(path.join(root, folderName))) {
      if (!name.endsWith(".jsonl")) continue;
      const file = path.join(root, folderName, name);
      const info = yield* fs.stat(file).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File") continue;
      transcripts.push({
        file,
        mtimeMs: Option.match(info.value.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
      });
    }
    transcripts.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const newest = transcripts[0];
    if (newest === undefined || newest.mtimeMs < input.sinceMs) continue;
    for (const { file } of transcripts.slice(0, TRANSCRIPTS_READ)) {
      const cwds = yield* sessionCwds(file).pipe(Effect.orElseSucceed((): string[] => []));
      // A session that changed directory records other paths too; only this folder's own counts.
      const cwd = cwds.find((candidate) => folderNameOf(candidate) === folderName);
      if (cwd === undefined) continue;
      projects.push({ name: path.basename(cwd), path: cwd, lastActiveMs: newest.mtimeMs });
      break;
    }
  }
  return projects.toSorted((a, b) => b.lastActiveMs - a.lastActiveMs);
});
