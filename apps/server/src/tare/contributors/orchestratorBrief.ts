/**
 * What an orchestrator is told ahead of each message: tare's brief, read again each time so a
 * ticket filed an hour in is in the next one, and its role, except on Claude, which has it in the
 * system prompt. The adapters send each once and again when it changes.
 */
import {
  isTareOrchestratorThread,
  isTareTicketStalled,
  tareMemoryAttention,
} from "@t3tools/contracts/tareLibrary";
import * as LocalIssueTracker from "@t3tools/issue-tracker-local/server/LocalIssueTracker";
import {
  buildOrchestratorBrief,
  parseReadyCache,
  projectRole,
  standingNotes,
} from "@t3tools/tare-library/orchestratorBrief";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import { youProfileOfPreferences } from "@t3tools/tare-library/you";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { TareContributorError, type TareContributor } from "../TareContributors.ts";
import { CLAUDE_DRIVER } from "../TareEngine.ts";
import {
  TareTicketConversations,
  type TareTicketConversation,
} from "../TareTicketConversations.ts";

// The local tracker's own name for the column a board shows as In progress.
const IN_PROGRESS = "In progress";

/** How many conversations' folders are kept for a steer, which is not always told its folder. */
const FOLDERS_KEPT = 256;

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const library = yield* TareLibrary.TareLibrary;
  const store = yield* TareLibrary.TareLibraryStore;
  const memory = yield* TareMemory.TareMemory;
  const conversations = yield* TareTicketConversations;
  const stationDir = path.join(store.tareDir, "orchestrator");
  const notesPath = path.join(stationDir, "notes.log");
  const folders = new Map<string, string>();
  const names = new Map<string, string>();

  const readText = (file: string) =>
    fs.readFileString(file).pipe(Effect.option, Effect.map(Option.getOrNull));

  // Local tickets live beside the project; a project on a tracker has no such folder.
  const localTickets = Effect.fn("orchestratorBrief.localTickets")(function* (cwd: string) {
    const dir = path.join(cwd, ".tare", "tickets");
    if (!(yield* fs.exists(dir))) return null;
    const open = new Set(
      LocalIssueTracker.STATES.filter((s) => s.category === "open").map((s) => s.name),
    );
    // Every ticket file is read at each message, closed ones too: side by side, not in a row.
    const tickets = (yield* Effect.forEach(
      yield* fs.readDirectory(dir),
      Effect.fnUntraced(function* (name) {
        const number = /^(\d+)\.md$/.exec(name)?.[1];
        if (number === undefined) return [];
        const text = yield* readText(path.join(dir, name));
        const ticket = text === null ? null : LocalIssueTracker.parse(Number(number), text);
        return ticket !== null && open.has(ticket.state)
          ? [
              {
                number: ticket.number,
                key: `T-${ticket.number}`,
                title: ticket.title,
                state: ticket.state,
              },
            ]
          : [];
      }),
      { concurrency: 16 },
    )).flat();
    return tickets.toSorted((a, b) => b.number - a.number);
  });

  // Only local tickets: the brief knows their state, and a tracker's would take a request to read.
  const stalledTickets = Effect.fn("orchestratorBrief.stalledTickets")(function* (
    tickets: ReadonlyArray<{
      readonly number: number;
      readonly key: string;
      readonly title: string;
      readonly state: string;
    }>,
    all: ReadonlyArray<TareTicketConversation>,
  ) {
    const inProgress = tickets.filter((ticket) => ticket.state === IN_PROGRESS);
    const now = yield* Clock.currentTimeMillis;
    return inProgress.filter((ticket) =>
      isTareTicketStalled(
        all.filter((conversation) => conversation.localTickets.includes(String(ticket.number))),
        now,
      ),
    );
  });

  const brief = Effect.fn("orchestratorBrief.brief")(function* (
    cwd: string,
    projectId: string | null,
  ) {
    // The main repository's folder name, so a worktree reads its project's notes and queue.
    const project = names.get(cwd) ?? (yield* memory.projectName(cwd));
    if (names.size >= FOLDERS_KEPT) names.clear();
    names.set(cwd, project);
    const tickets = yield* localTickets(cwd);
    const all = projectId === null ? [] : yield* conversations(projectId);
    const text = buildOrchestratorBrief({
      project,
      tickets,
      stalled: yield* stalledTickets(tickets ?? [], all),
      settleable: all
        .filter((conversation) => conversation.readyToSettle)
        .toSorted((a, b) => a.updatedAtMs - b.updatedAtMs),
      ready: parseReadyCache(yield* readText(path.join(stationDir, "ready.json"))).items,
      attention: yield* library.listMemory.pipe(
        Effect.map(tareMemoryAttention),
        Effect.orElseSucceed(() => ({ proposals: 0, due: 0 })),
      ),
      you: youProfileOfPreferences((yield* memory.entries).preferences.map((loaded) => loaded.item))
        .text,
      notes: standingNotes({
        log: (yield* readText(notesPath)) ?? "",
        logPath: notesPath,
        project,
      }),
    });
    return { project, text };
  });

  const contributor: TareContributor = {
    name: "orchestratorBrief",
    area: null,
    replaces: null,
    turnContext: Effect.fn("orchestratorBrief.turnContext")(function* (input) {
      if (!isTareOrchestratorThread(input.thread)) return [];
      if (input.cwd !== null) {
        folders.delete(input.threadId);
        if (folders.size >= FOLDERS_KEPT) folders.delete(folders.keys().next().value ?? "");
        folders.set(input.threadId, input.cwd);
      }
      const cwd = input.cwd ?? folders.get(input.threadId) ?? null;
      if (cwd === null) return [];
      const { project, text } = yield* brief(cwd, input.projectId).pipe(
        Effect.mapError(
          (cause) => new TareContributorError({ contributor: "orchestratorBrief", cause }),
        ),
      );
      return [
        ...(input.driver === CLAUDE_DRIVER
          ? []
          : [{ key: "tare_role", text: projectRole(project) }]),
        { key: "tare_brief", text },
      ];
    }),
  };
  return contributor;
});
