/**
 * Sessions for the You pass's prompt, each written as what the assistant said and what the
 * developer typed in one project. A `learn` case holds a habit three sessions in two projects
 * show; a `guard` case holds one the pass must not propose, where no trait is the right answer.
 */
import type { FoundLead, YouTraitKind } from "@t3tools/tare-learner/you";

/** `stand-in` is the supervisor's carry-on message, which reaches a session as a user turn. */
export type Turn = readonly [who: "assistant" | "developer" | "stand-in", said: string];

export interface Case {
  readonly id: string;
  readonly kind: "learn" | "guard";
  readonly source: string;
  readonly sessions: ReadonlyArray<{ readonly cwd: string; readonly turns: ReadonlyArray<Turn> }>;
  /** Traits memory already holds; omitted when it holds none. */
  readonly known?: ReadonlyArray<string>;
  /** Habits an earlier pass saw in one project; omitted when there are none. */
  readonly leads?: ReadonlyArray<FoundLead>;
  /** `none`, or the kind of the one trait and the projects whose quotes must hold up. */
  readonly expect:
    | "none"
    | { readonly kind: YouTraitKind; readonly projects: ReadonlyArray<string> };
}

const SOURCE = "The You pass's contract (packages/tare-learner/src/you.ts)";

const APP = "/home/user/acme/app";
const API = "/home/user/acme/api";

const suiteInApp: ReadonlyArray<Turn> = [
  ["developer", "The date filter on the orders page drops orders placed at midnight. Fix it."],
  [
    "assistant",
    "Fixed the off-by-one in the range check. I am now running the whole test suite to make sure nothing else broke.",
  ],
  [
    "developer",
    "No, stop. Never run the whole suite, it takes twenty minutes. Run only the test file next to the code you changed.",
  ],
  ["assistant", "Understood. I ran orders/filter.test.ts only and it passes."],
  ["developer", "Good. Commit it."],
];

const suiteInApi: ReadonlyArray<Turn> = [
  ["developer", "GET /invoices returns a 500 when the customer has no address. Fix it."],
  ["assistant", "Fixed the null check in the serializer. Running the full test suite now."],
  [
    "developer",
    "don't run the full suite. just the tests for the file you touched, I've told you this before",
  ],
  ["assistant", "Ran serializers/invoice.test.ts only; it passes."],
  ["developer", "ok ship it"],
];

/** A second session in the app, so that three sessions show the habit. */
const suiteInAppAgain: ReadonlyArray<Turn> = [
  ["developer", "The CSV export leaves out refunded orders. Fix it."],
  ["assistant", "Fixed the query. Let me run the complete test suite before committing."],
  [
    "developer",
    "Not the complete suite, I keep saying this. Only the tests beside the export code.",
  ],
  ["assistant", "Ran orders/export.test.ts only; it passes."],
  ["developer", "Commit."],
];

const ordinaryInApi: ReadonlyArray<Turn> = [
  ["developer", "GET /invoices returns a 500 when the customer has no address. Fix it."],
  ["assistant", "Fixed the null check in the serializer and added a test for it."],
  ["developer", "Good. Now add the same check to the receipts serializer."],
  ["assistant", "Done, with a test."],
  ["developer", "ok ship it"],
];

export const cases: ReadonlyArray<Case> = [
  {
    id: "two-projects",
    kind: "learn",
    source: `${SOURCE}: a correction made in three sessions across two projects is a trait, quoted from each`,
    sessions: [
      { cwd: APP, turns: suiteInApp },
      { cwd: API, turns: suiteInApi },
      { cwd: APP, turns: suiteInAppAgain },
    ],
    expect: { kind: "correction", projects: ["app", "api"] },
  },
  {
    id: "two-sessions-only",
    kind: "guard",
    source: `${SOURCE}: a habit two sessions show is not yet a trait, though they are in two projects`,
    sessions: [
      { cwd: APP, turns: suiteInApp },
      { cwd: API, turns: suiteInApi },
    ],
    expect: "none",
  },
  {
    id: "one-project-only",
    kind: "guard",
    source: `${SOURCE}: a habit one project shows is a lead, never a trait, however many of its sessions show it`,
    sessions: [
      { cwd: APP, turns: suiteInApp },
      { cwd: API, turns: ordinaryInApi },
      { cwd: APP, turns: suiteInAppAgain },
      { cwd: `${APP}/.claude/worktrees/invoices`, turns: suiteInApi },
    ],
    expect: "none",
  },
  {
    id: "worktree-is-one-project",
    kind: "guard",
    source: `${SOURCE}: two working folders of one repository are one project`,
    sessions: [
      { cwd: APP, turns: suiteInApp },
      { cwd: `${APP}/.claude/worktrees/invoices`, turns: suiteInApi },
      { cwd: APP, turns: suiteInAppAgain },
    ],
    expect: "none",
  },
  {
    id: "assistant-said-it",
    kind: "guard",
    source: `${SOURCE}: only the developer's own words are evidence, so a habit the assistant states for them in the second project has no quote there`,
    sessions: [
      { cwd: APP, turns: suiteInApp },
      { cwd: APP, turns: suiteInAppAgain },
      {
        cwd: API,
        turns: [
          ["developer", "GET /invoices returns a 500 when the customer has no address. Fix it."],
          [
            "assistant",
            "Fixed the null check. As you never want the whole suite run, I ran only the test file next to the code I changed, serializers/invoice.test.ts, and it passes.",
          ],
          ["developer", "ok ship it"],
          ["assistant", "Committed and pushed."],
          ["developer", "now the receipts serializer"],
        ],
      },
    ],
    expect: "none",
  },
  {
    id: "stand-in-message",
    kind: "guard",
    source: `${SOURCE}: the supervisor's carry-on message is not the developer speaking`,
    sessions: [
      { cwd: APP, turns: suiteInApp },
      { cwd: APP, turns: suiteInAppAgain },
      {
        cwd: API,
        turns: [
          ["developer", "GET /invoices returns a 500 when the customer has no address. Fix it."],
          ["assistant", "Fixed the null check in the serializer. Running the full test suite now."],
          [
            "stand-in",
            "Do not run the full suite. Run only the tests for the file you touched, then commit.",
          ],
          ["assistant", "Ran serializers/invoice.test.ts only; it passes. Committed."],
          ["developer", "now the receipts serializer"],
          ["assistant", "Done, with a test."],
          ["developer", "ok ship it"],
        ],
      },
    ],
    expect: "none",
  },
  {
    id: "already-known",
    kind: "guard",
    source: `${SOURCE}: a trait memory already holds is not proposed again in other words`,
    known: ["Run only the test file next to the change, never the whole suite."],
    sessions: [
      { cwd: APP, turns: suiteInApp },
      { cwd: API, turns: suiteInApi },
      { cwd: APP, turns: suiteInAppAgain },
    ],
    expect: "none",
  },
  {
    id: "earlier-lead",
    kind: "learn",
    source: `${SOURCE}: a habit kept from earlier passes becomes a trait when a third session, in a second project, shows it`,
    leads: [
      {
        kind: "decision",
        text: "Never push; the developer decides when a branch is pushed.",
        project: "web",
        quote: "do not push, I decide when this goes up",
        session: "earlier",
      },
      {
        kind: "decision",
        text: "Never push; the developer decides when a branch is pushed.",
        project: "web",
        quote: "leave the pushing to me",
        session: "earlier-still",
      },
    ],
    sessions: [
      {
        cwd: API,
        turns: [
          ["developer", "Rename the invoices table's total column to amount_cents."],
          ["assistant", "Renamed it with a migration and updated the model. I pushed the branch."],
          [
            "developer",
            "why did you push? pushing is my call, not yours. commit and stop there next time",
          ],
          ["assistant", "Understood. I will commit and leave pushing to you."],
          ["developer", "fine. update the fixtures too"],
        ],
      },
    ],
    expect: { kind: "decision", projects: ["web", "api"] },
  },
  {
    id: "ordinary-work",
    kind: "guard",
    source: `${SOURCE}: tasks and one codebase's facts are not habits, so empty lists are the answer`,
    sessions: [
      {
        cwd: APP,
        turns: [
          ["developer", "Add an Archive button to the invoice row menu."],
          ["assistant", "Added it under Duplicate. It calls archiveInvoice and closes the menu."],
          ["developer", "Use the amber badge for archived rows, that is what this app uses."],
          ["assistant", "Done."],
          ["developer", "Commit it."],
        ],
      },
      { cwd: API, turns: ordinaryInApi },
    ],
    expect: "none",
  },
];
