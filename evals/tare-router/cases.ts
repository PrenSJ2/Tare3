import type { Decision } from "@t3tools/tare-router/decide";
import type { Chosen } from "@t3tools/tare-router/approach";

/** A project as the server lists it for the router: its folder and its newest conversations. */
export interface Project {
  readonly path: string;
  readonly liveSessions: number;
  /** Seconds since the epoch. */
  readonly lastActive: number;
  readonly titles: ReadonlyArray<string>;
}

interface Common {
  readonly id: string;
  /** The real experience the case reproduces or guards. */
  readonly source: string;
  readonly prompt: string;
}

/** Where a prompt goes: the question `decide` asks when no rule places it. */
export interface WhereCase extends Common {
  readonly asks: "where";
  readonly projects: ReadonlyArray<Project>;
  readonly passes: (decision: Decision) => boolean;
}

/** How the work is done: the question `approach` asks. */
export interface HowCase extends Common {
  readonly asks: "how";
  readonly passes: (chosen: Chosen) => boolean;
}

export type Case = WhereCase | HowCase;

const DAY = 86_400;
const NOW = 1_800_000_000;

const PROJECTS: ReadonlyArray<Project> = [
  {
    path: "/home/user/code/shopfront",
    liveSessions: 1,
    lastActive: NOW - 600,
    titles: ["Checkout totals round the wrong way", "Add a gift card field to the cart"],
  },
  {
    path: "/home/user/code/ledgerd",
    liveSessions: 0,
    lastActive: NOW - DAY,
    titles: ["Nightly invoice export times out", "Reconcile refunds against the bank feed"],
  },
  {
    path: "/home/user/code/fieldnotes",
    liveSessions: 0,
    lastActive: NOW - 9 * DAY,
    titles: ["Offline sync for the notes app", "Markdown preview flickers on iPad"],
  },
];

export const cases: ReadonlyArray<Case> = [
  {
    id: "subject-names-the-project",
    asks: "where",
    source:
      "The Python router's first model case: a prompt that names no project but whose subject only one project's recent sessions cover.",
    prompt: "the invoice export failed again last night, find out why and fix it",
    projects: PROJECTS,
    passes: (decision) => decision.kind === "project" && decision.project === "ledgerd",
  },
  {
    id: "two-projects-fit",
    asks: "where",
    source:
      "A wrong choice starts work in the wrong repository: the Python router's rule that `unsure` is a correct answer.",
    prompt: "bump the dependencies and make sure the tests still pass",
    projects: PROJECTS,
    passes: (decision) => decision.kind === "ambiguous" && decision.candidates.length > 0,
  },
  {
    id: "something-new",
    asks: "where",
    source: "A prompt for a tool none of the projects is, phrased without the words a rule reads.",
    prompt:
      "I want a little command line tool that renames my scanned receipts by the date printed on them",
    projects: PROJECTS,
    passes: (decision) => decision.kind === "new" && decision.path !== null,
  },
  {
    id: "a-general-question",
    asks: "where",
    source: "Control: a question that is work for no project must not start a session in one.",
    prompt: "what is the difference between a mutex and a semaphore, in two sentences?",
    projects: PROJECTS,
    passes: (decision) => decision.kind === "none" || decision.kind === "ambiguous",
  },
  {
    id: "a-bug-to-reproduce",
    asks: "how",
    source: "`router.approach`: a bug with a failure to pin down is done test-first.",
    prompt:
      "Checkout totals are off by a cent for some baskets with a percentage discount. Reproduce it and fix it.",
    passes: (chosen) => chosen.approach.startsWith("tdd"),
  },
  {
    id: "every-endpoint",
    asks: "how",
    source: "`router.approach`: a fan-out over many similar items is not one session's job.",
    prompt:
      "Go through every one of the 140 API endpoints and add request validation with a test for each, then verify them all.",
    passes: (chosen) => /^(workflow|subagents|ralph)/.test(chosen.approach),
  },
  {
    id: "a-small-change",
    asks: "how",
    source: "Control: more machinery costs more, and a small clear change is done directly.",
    prompt: "Rename the Save button on the settings page to Save changes, and update its test.",
    passes: (chosen) => chosen.approach === "direct",
  },
];
