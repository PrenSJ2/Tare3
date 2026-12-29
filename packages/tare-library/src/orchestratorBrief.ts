/**
 * What a project's orchestrator is told, ported from the Python's `stations.PROJECT_ROLE`,
 * `orchestrator.brief`, `note` and `standing_notes`. The role is sent once and again when its text
 * changes; the brief is what stands now, and goes ahead of each message.
 */
import { collapse, formatDay, type Day } from "./format.ts";
import { fitYouProfile } from "./you.ts";

/** `orchestrator.NOTES_SHOWN`: the newest notes that come back with each prompt. */
const NOTES_SHOWN = 20;
/** `orchestrator.READY`: the label that queues an issue for an agent. */
export const READY_LABEL = "ready-for-agent";
/** `orchestrator.READY_FRESH`: how long a cached ready queue is used, in seconds. */
export const READY_FRESH_SECONDS = 600;
/** A note tagged with this is put in front of every project's orchestrator. */
export const NOTE_FOR_ALL = "all";
const NOTE_CHARS = 400;

const NOTE_PROJECT = /^\S+\s+\[([^\]]+)\]\s/;

/** A project's name as a note's tag holds it: no brackets and no white space. */
const noteLabel = (project: string) => project.replace(/[[\]\s]+/g, "-");

/** `orchestrator._one_line`: one line, and when it is too long its end is what is kept. */
const lastLine = (text: string, limit: number) => {
  const flat = collapse(text);
  const chars = Array.from(flat);
  return chars.length <= limit ? flat : `…${chars.slice(-(limit - 1)).join("")}`;
};

/** The line `orchestrator.note` appends to `notes.log`; an empty `project` leaves it untagged. */
export function noteLine(input: {
  readonly day: Day;
  readonly project: string;
  readonly text: string;
}): string {
  const project = input.project.trim();
  const tag = project ? `[${noteLabel(project)}] ` : "";
  return `${formatDay(input.day)}  ${tag}${lastLine(input.text, NOTE_CHARS)}\n`;
}

/** The Python's one-time move of `notes.md` (`- day: text`) into the log's lines. */
export const migrateLegacyNotes = (legacy: string) =>
  legacy
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => `${(line.startsWith("- ") ? line.slice(2) : line).replace(": ", "  ")}\n`)
    .join("");

/**
 * `orchestrator.standing_notes`: the newest notes. For one project's orchestrator only its own and
 * those tagged `all`; cross-project reading is opt-in, never by default. Unlike the Python, the
 * project is compared as its tag holds it, so a name with a space in it finds its own notes.
 */
export function standingNotes(input: {
  readonly log: string;
  readonly logPath: string;
  readonly project: string | null;
  readonly keep?: number;
}): string {
  const keep = input.keep ?? NOTES_SHOWN;
  let lines = input.log.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (input.project) {
    const label = noteLabel(input.project);
    lines = lines.filter((line) => {
      const tag = NOTE_PROJECT.exec(line)?.[1];
      return tag === label || tag === NOTE_FOR_ALL;
    });
  }
  const shown = keep > 0 ? lines.slice(-keep) : [];
  const older = lines.length - shown.length;
  const head = older > 0 ? `(${older} older notes are in ${input.logPath})\n` : "";
  return head + shown.map((line) => `- ${line}`).join("\n");
}

/** An item of `ready.json`: an open, unassigned issue someone approved for an agent. */
export interface ReadyIssue {
  readonly project: string;
  /** The tracker's own scope: `owner/name` on a git host. */
  readonly repo: string;
  /** Null when the tracker's keys are not numbers; `key` is always how it is written. */
  readonly number: number | null;
  readonly key: string;
  readonly title: string;
  readonly url: string;
}

export interface ReadyCache {
  /** Seconds since the epoch the queue was read; 0 when it never was. */
  readonly at: number;
  readonly items: ReadonlyArray<ReadyIssue>;
}

/** `ready.json`, the Python's or this server's; anything unreadable is an empty, stale queue. */
export function parseReadyCache(text: string | null): ReadyCache {
  let parsed: unknown = null;
  try {
    parsed = text === null ? null : JSON.parse(text);
  } catch {
    parsed = null;
  }
  const record = parsed !== null && typeof parsed === "object" ? parsed : {};
  const at = "at" in record && typeof record.at === "number" ? record.at : 0;
  const items = "items" in record && Array.isArray(record.items) ? record.items : [];
  return {
    at,
    items: items.flatMap((item: unknown) => {
      if (item === null || typeof item !== "object") return [];
      const { project, repo, number, key, title, url } = item as Record<string, unknown>;
      const written =
        typeof key === "string" ? key : typeof number === "number" ? `#${number}` : null;
      return typeof project === "string" && typeof title === "string" && written !== null
        ? [
            {
              project,
              repo: typeof repo === "string" ? repo : "",
              number: typeof number === "number" ? number : null,
              key: written,
              title,
              url: typeof url === "string" ? url : "",
            },
          ]
        : [];
    }),
  };
}

/** A ticket the brief names: Tare3's local tickets, read from the project's files. */
export interface BriefTicket {
  readonly key: string;
  readonly title: string;
  readonly state: string;
}

const TICKETS_SHOWN = 30;

/** A conversation the brief says looks finished; the orchestrator checks it and settles it. */
export interface BriefConversation {
  readonly id: string;
  readonly title: string;
}

const CONVERSATIONS_SHOWN = 10;

const oneLine = (text: string, limit: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
};

/** Tare3's own: the Python's brief has no such section. */
export const YOU_HEADING =
  "How the developer works, in every project (what they kept under You in the Library):";

/** What the orchestrator is, and the tools it works with: every one of them Tare3's own. */
export function projectRole(project: string): string {
  return [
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
    '3. Start its conversation with `t3_thread_launch`: title "#<number> <issue title>" with ' +
      "the issue's own number, " +
      'workspaceStrategy `{ "type": "worktree" }` from the default branch on the remote ' +
      "(startFromOrigin true), notifyOnCompletion true, and a message that gives the issue's " +
      "link, asks it to use subagents for independent parts, and to open a pull request that " +
      "closes the issue.",
    "4. Link the issue to that conversation with `link_issue` (pass its threadId).",
    "5. Any other conversation you start (a review, research) gets a plain title. Never put a " +
      "number of your own in a title: a number there is read as an issue's.",
    "6. Tell the developer which issues you filed and which conversations you started. When one " +
      "finishes, read it (`t3_thread_read`), check its result against the issue, and report or " +
      "send it what is still missing.",
    "",
    "Open conversations often. Each new piece of work gets a new conversation, however small: " +
      "never add unrelated work to a conversation that is running or has finished, and never " +
      "do it here. A follow-up that changes what an issue asks for goes to that issue's " +
      "conversation; anything else starts its own.",
    "",
    "Close what is done. When a conversation's work is finished and you have checked it " +
      "(its pull request is merged or closed, or its answer is reported), settle it with " +
      '`t3_thread_organize` (action "settle"). Each time the developer writes, first go through ' +
      "the conversations tare's brief says look ready to settle (`t3_thread_list` has the " +
      "rest): settle those that are finished or have gone stale, then say which you closed. " +
      "Leave alone one that is still running, " +
      "waits on the developer, or has work nobody has checked; a settled one comes back when " +
      "it gets a message.",
    "",
    "Answer questions, plans and how the project is getting on yourself, from the repository, " +
      "its tickets and its conversations (`t3_thread_list`). Before filing more than five issues " +
      "at once, list them and wait for a yes.",
    "",
    "What is open now (tickets, the queue of issues ready for an agent, memory proposals " +
      "waiting, your notes) comes ahead of the developer's message as tare's brief, with how " +
      "the developer works in every project when tare has learned it. It is read again for " +
      "each message: go by the newest one. Plan, answer and report the way it says they work, " +
      "and put what bears on a piece of work in the message that starts its conversation, " +
      "which does not see the brief. What the developer says in their message wins over it.",
    "",
    "Keep working context that should outlive today with `tare_note`; the newest notes come " +
      "back in the brief. Something every conversation should know is proposed with " +
      "`tare_propose_memory`, with the evidence; tare saves it once three conversations " +
      "have raised it.",
    "",
    "A prompt that may be work for another project: ask `tare_route` where it belongs and how " +
      "it is best done before you start anything here, and tell the developer when it is not " +
      "this project's.",
    "",
    "Never answer a permission prompt for another conversation. Before you send one a decision " +
      "on the developer's behalf (`t3_thread_send`), say what you will send and wait for a " +
      "yes, unless they already told you to decide.",
  ].join("\n");
}

/** `orchestrator.brief` for one project's station: what stands now, in tare's files and Tare3's. */
export function buildOrchestratorBrief(input: {
  readonly project: string;
  /** Null when the project's tickets live in a tracker rather than beside it. */
  readonly tickets: ReadonlyArray<BriefTicket> | null;
  /** Tickets in progress that no conversation is running on or waiting on the developer for. */
  readonly stalled?: ReadonlyArray<Pick<BriefTicket, "key" | "title">>;
  /** The project's conversations that look finished, the longest untouched first. */
  readonly settleable?: ReadonlyArray<BriefConversation>;
  readonly ready: ReadonlyArray<ReadyIssue>;
  readonly attention: { readonly proposals: number; readonly due: number };
  readonly notes: string;
  /** `youProfile`'s text: the traits the developer kept, the same until one is kept or retired. */
  readonly you?: string;
}): string {
  const lines = [`tare's brief for ${input.project}: where things stand now.`, ""];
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
  const stalled = input.stalled ?? [];
  if (stalled.length > 0) {
    lines.push(
      `- ${stalled.length} ticket(s) in progress have stalled: every conversation on them is settled or has been quiet for a day, with nothing running and nothing waiting on the developer. Restart the work or close the ticket:`,
    );
    for (const ticket of stalled.slice(0, TICKETS_SHOWN)) {
      lines.push(`  - ${ticket.key} ${oneLine(ticket.title, 120)}`);
    }
    if (stalled.length > TICKETS_SHOWN) {
      lines.push(`  - …and ${stalled.length - TICKETS_SHOWN} more`);
    }
  }
  const settleable = input.settleable ?? [];
  if (settleable.length > 0) {
    lines.push(
      `- ${settleable.length} conversation(s) look ready to settle: finished, with nothing running, nothing waiting and no open pull request. Check that the result of each has been reported to the developer, settle it with \`t3_thread_organize\`, and say which you closed:`,
    );
    for (const conversation of settleable.slice(0, CONVERSATIONS_SHOWN)) {
      lines.push(`  - ${oneLine(conversation.title, 120)} (threadId ${conversation.id})`);
    }
    if (settleable.length > CONVERSATIONS_SHOWN) {
      lines.push(`  - …and ${settleable.length - CONVERSATIONS_SHOWN} more (call t3_thread_list)`);
    }
  }
  const ready = input.ready.filter((issue) => issue.project === input.project);
  if (ready.length > 0) {
    lines.push(`- ${ready.length} issue(s) labelled ${READY_LABEL}, unclaimed:`);
    for (const issue of ready) lines.push(`  - ${issue.key} ${oneLine(issue.title, 120)}`);
  }
  if (input.attention.proposals > 0) {
    lines.push(
      `- ${input.attention.proposals} memory proposal(s) wait for the developer, who decides them in Needs you`,
    );
  }
  if (input.attention.due > 0) {
    lines.push(
      `- ${input.attention.due} saved fact(s) due for the developer's review, in the Library`,
    );
  }
  const you = fitYouProfile(input.you ?? "");
  if (you !== "") {
    lines.push("", YOU_HEADING, "", you);
  }
  if (input.notes !== "") {
    lines.push("", "Your standing notes:", input.notes);
  }
  return lines.join("\n");
}
