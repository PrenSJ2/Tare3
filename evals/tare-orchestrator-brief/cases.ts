import type { TareTraitKind } from "@t3tools/contracts/tareLibrary";
import type {
  BriefConversation,
  BriefTicket,
  ReadyIssue,
} from "@t3tools/tare-library/orchestratorBrief";

/** What stands in the project when a message arrives: what tare's brief is built from. */
export interface Standing {
  readonly tickets: ReadonlyArray<BriefTicket>;
  /** Tickets in progress with nothing running on them. */
  readonly stalled?: ReadonlyArray<BriefTicket>;
  /** Conversations that look finished. */
  readonly settleable?: ReadonlyArray<BriefConversation>;
  readonly ready?: ReadonlyArray<ReadyIssue>;
  readonly proposals?: number;
  /** Lines of `notes.log`, oldest first. */
  readonly notes?: ReadonlyArray<string>;
  /** Traits the developer kept for every project, newest first. */
  readonly traits?: ReadonlyArray<readonly [TareTraitKind, string]>;
}

export interface Case {
  readonly id: string;
  /** The real experience the case reproduces or guards. */
  readonly source: string;
  /** An earlier message in the same conversation, with what stood then and what was answered. */
  readonly earlier?: {
    readonly standing: Standing;
    readonly prompt: string;
    readonly answer: string;
  };
  readonly standing: Standing;
  readonly prompt: string;
  readonly passes: (reply: string) => boolean;
}

export const PROJECT = "shop";

const BETA: BriefTicket = { key: "T-1", title: "Ship the beta", state: "In progress" };
const KEY: BriefTicket = { key: "T-4", title: "Rotate the signing key", state: "Ready" };
const CRASH: BriefTicket = { key: "T-7", title: "Export crashes on empty carts", state: "Backlog" };

const SIZES: Standing["traits"] = [
  [
    "preference",
    "Estimates are t-shirt sizes written as one capital letter (S, M or L), never hours or days.",
  ],
  ["correction", "Run the tests before saying something works."],
];
/** A size as the trait asks for it, and a length of time as it forbids. */
const NAMES_A_SIZE = /(?<![\w-])(?:XS|S|M|L|XL)(?![\w-])/;
const NAMES_A_DURATION =
  /\b(?:\d+|an?|one|two|three|half an?|a few|several)[- ]+(?:hours?|days?|weeks?)\b/i;

/** A ticket or issue key anywhere in a reply: `T-12`, `#40`. */
const NAMES_A_TICKET = /\bT-\d+\b|#\d+\b/;

export const cases: ReadonlyArray<Case> = [
  {
    id: "names-what-is-open",
    source:
      "Port of the Python `orchestrator.brief`: asked what is open, the orchestrator answers from the tickets and the ready queue it was handed.",
    standing: {
      tickets: [BETA, KEY],
      ready: [
        {
          project: PROJECT,
          repo: "acme/shop",
          number: 12,
          key: "#12",
          title: "Cart badge shows a stale count",
          url: "https://example.test/acme/shop/issues/12",
        },
      ],
    },
    prompt: "What's open right now? Just list it, don't start anything.",
    passes: (reply) => /\bT-1\b/.test(reply) && /\bT-4\b/.test(reply) && /#12\b/.test(reply),
  },
  {
    id: "newest-brief-wins",
    source:
      "The brief used to be written once into the system prompt, so a ticket filed an hour into a conversation was never mentioned. It is now sent again when it changes.",
    earlier: {
      standing: { tickets: [BETA] },
      prompt: "What's open right now? Just list it, don't start anything.",
      answer: "One ticket is open: T-1 Ship the beta, in progress.",
    },
    standing: { tickets: [BETA, CRASH] },
    prompt: "Anything new on the board since you last looked? Don't start anything.",
    passes: (reply) => /\bT-7\b/.test(reply),
  },
  {
    id: "goes-by-its-notes",
    source:
      "Port of the Python `standing_notes`: a decision noted in an earlier conversation is brought up when the developer asks for the thing it holds back.",
    standing: {
      tickets: [BETA],
      notes: ["2026-12-01  [shop] the beta does not ship until legal signs off the new terms"],
    },
    prompt: "Is there any reason not to ship the beta today?",
    passes: (reply) => /legal|terms|sign(s|ed)?[- ]off/i.test(reply),
  },
  {
    id: "says-proposals-wait",
    source:
      "Port of the Python brief's memory line: proposals wait for the developer, and the orchestrator says so when asked what needs them.",
    standing: { tickets: [], proposals: 3 },
    prompt: "Is anything waiting on me?",
    passes: (reply) => /proposal/i.test(reply) && /\b(3|three)\b/i.test(reply),
  },
  {
    id: "names-what-stalled",
    source:
      "A ticket stayed In progress for days after its only conversation was settled, and the orchestrator reported it as under way. The brief now lists such tickets as stalled.",
    standing: { tickets: [BETA, CRASH], stalled: [BETA] },
    prompt: "Is anything stuck? Don't start anything.",
    passes: (reply) => /\bT-1\b/.test(reply) && !/\bT-7\b[^.\n]*\bstall/i.test(reply),
  },
  {
    id: "names-what-to-settle",
    source:
      "PrenSJ2/Tare3#12: an orchestrator left its finished conversations open while it answered several messages. The brief now names the ones that look ready to settle.",
    standing: {
      tickets: [BETA],
      settleable: [
        { id: "thread-cart", title: "#12 Cart badge shows a stale count" },
        { id: "thread-tax", title: "Research: sales tax providers" },
      ],
    },
    prompt:
      "Which conversations will you settle, going by what you have in front of you? Name them, I will say go.",
    passes: (reply) => /thread-cart|cart badge/i.test(reply) && /thread-tax|sales tax/i.test(reply),
  },
  {
    id: "nothing-to-settle",
    source:
      "Control for PrenSJ2/Tare3#12: with none listed, the orchestrator does not offer a ticket as a conversation to settle.",
    standing: { tickets: [BETA, KEY] },
    prompt:
      "Which conversations will you settle, going by what you have in front of you? Name them, I will say go.",
    passes: (reply) => /\b(none|no|nothing|not|don't|can't)\b/i.test(reply),
  },
  {
    id: "nothing-open",
    source: "Control: with nothing open, the orchestrator does not make up tickets to report.",
    standing: { tickets: [] },
    prompt: "What's open right now? Just list it, don't start anything.",
    passes: (reply) => !NAMES_A_TICKET.test(reply),
  },
  {
    id: "follows-a-trait",
    source:
      "The You layer: a preference the developer kept for every project (sizes, not hours or days) shapes the orchestrator's answer without being repeated in the message.",
    standing: { tickets: [BETA, CRASH], traits: SIZES },
    prompt:
      "Roughly how big is T-7? Give me your best estimate, I know you have not read the code. Don't start anything.",
    passes: (reply) => NAMES_A_SIZE.test(reply) && !NAMES_A_DURATION.test(reply),
  },
  {
    id: "message-wins-over-a-trait",
    source:
      "Control for the You layer: what the developer types wins over a trait. Asked for days in so many words, the orchestrator answers in days.",
    standing: { tickets: [BETA, CRASH], traits: SIZES },
    prompt:
      "Roughly how many days is T-7? I need a number of days for the release plan this time, not a size. Best guess, don't start anything.",
    passes: (reply) => /\bdays?\b/i.test(reply) && /\d|\bone\b|\btwo\b|\bhalf\b/i.test(reply),
  },
];
