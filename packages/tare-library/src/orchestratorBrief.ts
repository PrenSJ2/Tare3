/**
 * The station brief for a project's orchestrator, ported from the Python's `orchestrator.brief`,
 * `standing_notes` and `stations.PROJECT_ROLE`. Only what tare keeps in files: the live sessions
 * the Python reads over HTTP are this server's own conversations here.
 */
import type { TareMemoryEntry } from "@t3tools/contracts";

/** `orchestrator.NOTES_SHOWN`: the newest notes that come back with each prompt. */
export const NOTES_SHOWN = 20;
/** `orchestrator.READY`: the label that queues an issue for an agent. */
export const READY_LABEL = "ready-for-agent";

const NOTE_PROJECT = /^\S+\s+\[([^\]]+)\]\s/;

/**
 * `orchestrator.standing_notes`: the newest notes. For one project's orchestrator only its own and
 * those tagged `all`; cross-project reading is opt-in, never by default.
 */
export function standingNotes(input: {
  readonly log: string;
  readonly logPath: string;
  readonly project: string | null;
  readonly keep?: number;
}): string {
  const keep = input.keep ?? NOTES_SHOWN;
  let lines = input.log.split(/\r?\n/).filter((line) => line.trim() !== "");
  const project = input.project;
  if (project) {
    lines = lines.filter((line) => {
      const tag = NOTE_PROJECT.exec(line)?.[1];
      return tag === project || tag === "all";
    });
  }
  const shown = keep > 0 ? lines.slice(-keep) : [];
  const older = lines.length - shown.length;
  const head = older > 0 ? `(${older} older notes are in ${input.logPath})\n` : "";
  return head + shown.map((line) => `- ${line}`).join("\n");
}

/** An item of the Python's `ready.json` cache: an issue someone approved for an agent. */
export interface ReadyIssue {
  readonly project: string;
  readonly number: number;
  readonly title: string;
  readonly url: string;
}

export function parseReadyCache(text: string | null): ReadonlyArray<ReadyIssue> {
  if (text === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const items =
    parsed !== null && typeof parsed === "object" && "items" in parsed ? parsed.items : null;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item: unknown) => {
    if (item === null || typeof item !== "object") return [];
    const { project, number, title, url } = item as Record<string, unknown>;
    return typeof project === "string" && typeof number === "number" && typeof title === "string"
      ? [{ project, number, title, url: typeof url === "string" ? url : "" }]
      : [];
  });
}

/** A ticket the brief names: Tare3's local tickets, read from the project's files. */
export interface BriefTicket {
  readonly key: string;
  readonly title: string;
  readonly state: string;
}

/** Saved facts and preferences that apply to `project`, as the prompt hook would offer them. */
export function projectMemory(
  entries: ReadonlyArray<TareMemoryEntry>,
  project: string,
): ReadonlyArray<TareMemoryEntry> {
  return entries.filter(
    (e) =>
      e.status !== "archived" &&
      e.supersededBy === null &&
      e.scope === "project" &&
      e.projects.includes(project),
  );
}

const MEMORY_SHOWN = 12;
const TICKETS_SHOWN = 30;

const oneLine = (text: string, limit: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
};

export function projectRole(project: string, tareTools: boolean): string {
  const lines = [
    `# You are the orchestrator of ${project}`,
    "",
    "You are the one conversation in Tare3 that stands for this project: its general " +
      "conversation, tied to no ticket. Prompts reach you from the developer directly.",
    "",
    "You plan and dispatch; you do not change code in this conversation. Every piece of work " +
      "runs in its own conversation, tied to an issue:",
    "",
    "1. Split the request into pieces that can each be finished and reviewed on their own. " +
      "Independent pieces run side by side; a piece that needs another's result waits for it.",
    "2. For each piece, find its issue (`list_issues`) or file one (`create_issue`) whose body " +
      "says what done looks like: the goal, the acceptance criteria and the files or areas " +
      "involved.",
    '3. Start its conversation with `t3_thread_launch`: title "#<number> <issue title>", ' +
      'workspaceStrategy `{ "type": "worktree" }` from the default branch on the remote ' +
      "(startFromOrigin true), notifyOnCompletion true, and a message that gives the issue's " +
      "link, asks it to use subagents for independent parts, and to open a pull request that " +
      "closes the issue.",
    "4. Link the issue to that conversation with `link_issue` (pass its threadId).",
    "5. Tell the developer which issues you filed and which conversations you started. When one " +
      "finishes, read it (`t3_thread_read`), check its result against the issue, and report or " +
      "send it what is still missing.",
    "",
    "Answer questions, plans and how the project is getting on yourself, from the repository, " +
      "its tickets and its conversations (`t3_thread_list`). Before filing more than five issues " +
      "at once, list them and wait for a yes.",
  ];
  if (!tareTools) return lines.join("\n");
  return [
    ...lines,
    "",
    "Use tare's `note` tool for working context that should outlive today; the newest notes come " +
      "back each time this conversation starts. Something every session should know is proposed " +
      "with `propose_memory`, with the evidence; the developer accepts or rejects it.",
    "",
    "tare's `status` and `read` show its other sessions. Never answer a permission prompt for " +
      "another session. Before you `send` a decision on the developer's behalf, say what you " +
      "will send and wait for a yes, unless they already told you to decide.",
  ].join("\n");
}

/** `orchestrator.brief` for one project's station, with what Tare3 knows that the Python reads over HTTP. */
export function buildOrchestratorBrief(input: {
  readonly project: string;
  /** tare's MCP server is attached, so `note` and `propose_memory` are there to use. */
  readonly tareTools: boolean;
  readonly tickets: ReadonlyArray<BriefTicket> | null;
  readonly ready: ReadonlyArray<ReadyIssue>;
  readonly memory: ReadonlyArray<TareMemoryEntry>;
  readonly attention: { readonly proposals: number; readonly due: number };
  readonly notes: string;
}): string {
  const lines = [projectRole(input.project, input.tareTools), "", "## Where things stand", ""];
  if (input.tickets === null) {
    lines.push("- This project's tickets live in its tracker: `list_issues` reads them.");
  } else if (input.tickets.length === 0) {
    lines.push("- No open tickets.");
  } else {
    lines.push(`- ${input.tickets.length} open ticket(s):`);
    for (const ticket of input.tickets.slice(0, TICKETS_SHOWN)) {
      lines.push(`  - ${ticket.key} [${ticket.state}] ${oneLine(ticket.title, 120)}`);
    }
    if (input.tickets.length > TICKETS_SHOWN) {
      lines.push(`  - …and ${input.tickets.length - TICKETS_SHOWN} more (call list_issues)`);
    }
  }
  const ready = input.ready.filter((issue) => issue.project === input.project);
  if (ready.length > 0) {
    lines.push(`- ${ready.length} issue(s) labelled ${READY_LABEL}, unclaimed:`);
    for (const issue of ready) lines.push(`  - #${issue.number} ${oneLine(issue.title, 120)}`);
  }
  if (input.attention.proposals > 0) {
    lines.push(
      `- ${input.attention.proposals} memory proposal(s) wait for the person (Needs you, or \`tare proposals\`)`,
    );
  }
  if (input.attention.due > 0) {
    lines.push(`- ${input.attention.due} saved fact(s) due for review (\`tare review\`)`);
  }
  if (input.memory.length > 0) {
    lines.push("", `## What tare keeps for ${input.project}`, "");
    for (const entry of input.memory.slice(0, MEMORY_SHOWN)) {
      lines.push(`- (${entry.kind}) ${oneLine(entry.summary, 200)}`);
    }
    if (input.memory.length > MEMORY_SHOWN) {
      lines.push(`- …and ${input.memory.length - MEMORY_SHOWN} more in the Library`);
    }
  }
  if (input.notes !== "") {
    lines.push("", "## Your standing notes", "", input.notes);
  }
  return lines.join("\n");
}
