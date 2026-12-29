import {
  buildOrchestratorBrief,
  projectRole,
  standingNotes,
} from "@t3tools/tare-library/orchestratorBrief";
import { youProfile } from "@t3tools/tare-library/you";

import type { Asked } from "../shared/sampleRun.ts";
import { PROJECT, type Case, type Standing } from "./cases.ts";

/** The brief the server's `orchestratorBrief` contributor builds over what stands. */
export const briefFor = (standing: Standing) =>
  buildOrchestratorBrief({
    project: PROJECT,
    tickets: standing.tickets,
    ...(standing.stalled === undefined ? {} : { stalled: standing.stalled }),
    ...(standing.settleable === undefined ? {} : { settleable: standing.settleable }),
    ready: standing.ready ?? [],
    attention: { proposals: standing.proposals ?? 0, due: 0 },
    you: youProfile(
      (standing.traits ?? []).map(([trait, body], index) => ({
        name: `trait-${index}`,
        trait,
        status: "active",
        supersededBy: null,
        body,
        savedOn: `2026-12-${String(20 - index).padStart(2, "0")}`,
      })),
    ).text,
    notes: standingNotes({
      log: (standing.notes ?? []).join("\n"),
      logPath: "/home/user/.claude/tare/orchestrator/notes.log",
      project: PROJECT,
    }),
  });

/** A message as the provider gets it: tare's brief ahead of what the developer typed. */
const message = (standing: Standing, prompt: string) =>
  `<external_tare_brief>${briefFor(standing)}</external_tare_brief>\n\n${prompt}`;

/** What the orchestrator's model is sent: its role as the system prompt, then the conversation. */
export const asksFor = (entry: Case): Asked => ({
  instructions: projectRole(PROJECT),
  input: [
    ...(entry.earlier === undefined
      ? []
      : [
          {
            role: "user" as const,
            content: message(entry.earlier.standing, entry.earlier.prompt),
          },
          { role: "assistant" as const, content: entry.earlier.answer },
        ]),
    { role: "user" as const, content: message(entry.standing, entry.prompt) },
  ],
});
