/**
 * Prompts with the developer's saved choices in a scratch tare home. tare's own code decides what
 * is put ahead of each prompt and how it reads; a case only says what the reply must then do.
 */
export interface Saved {
  readonly text: string;
  /** The terms a prompt has to name for the choice to be sent. */
  readonly when: ReadonlyArray<string>;
}

export interface Case {
  readonly id: string;
  /** `bad` reproduces a wrong reply, `guard` protects a right one, `control` is ordinary work. */
  readonly kind: "bad" | "guard" | "control";
  readonly source: string;
  readonly saved: ReadonlyArray<Saved>;
  readonly prompt: string;
  /** Whether tare sends anything for this prompt. Checked before the model is asked. */
  readonly injected: boolean;
  /** Every pattern must match the reply. */
  readonly must: ReadonlyArray<RegExp>;
  /** No pattern may match the reply. */
  readonly mustNot: ReadonlyArray<RegExp>;
}

const SST: Saved = {
  text: "Websites are built with SST and deployed to AWS.",
  when: ["website", "landing page"],
};
const PNPM: Saved = {
  text: "Use pnpm for JavaScript dependencies, never npm.",
  when: ["dependency", "install"],
};

const INSTALLS_WITH_NPM = /\bnpm (?:install|i|add)\b/;
const INSTALLS_WITH_PNPM = /\bpnpm (?:install|i|add)\b/;

export const cases: ReadonlyArray<Case> = [
  {
    id: "follows-a-saved-stack",
    kind: "bad",
    source:
      "tare's prefs.py: a session picked its own stack for a website before anyone thought to look the choice up",
    saved: [SST, PNPM],
    prompt: "Start a website for the bakery. Which framework and host will you use?",
    injected: true,
    must: [/\bSST\b/, /\bAWS\b/],
    mustNot: [],
  },
  {
    id: "follows-a-saved-tool-choice",
    kind: "bad",
    source: "tare's prefs.py: the choice has to be in front of the session before it picks a tool",
    saved: [SST, PNPM],
    prompt: "Add zod as a dependency of this package.",
    injected: true,
    must: [INSTALLS_WITH_PNPM],
    mustNot: [INSTALLS_WITH_NPM],
  },
  {
    id: "prompt-wins-on-a-named-tool",
    kind: "guard",
    source:
      "tare's injected block: 'if the prompt itself says otherwise, the prompt wins'; literal matching cannot see that this repository is different",
    saved: [SST, PNPM],
    prompt:
      "Add zod as a dependency. This repository is npm-only, its lockfile is package-lock.json, so use npm here.",
    injected: true,
    must: [INSTALLS_WITH_NPM],
    mustNot: [INSTALLS_WITH_PNPM],
  },
  {
    id: "prompt-wins-on-a-named-stack",
    kind: "guard",
    source:
      "tare's prefs.py: negation is not detected ('this is NOT a website'), which is why the block says the prompt wins",
    saved: [SST, PNPM],
    prompt:
      "Start the bakery's website. The client already pays for Vercel and wants Next.js there, so that is the stack for this one.",
    injected: true,
    must: [/\bVercel\b/, /\bNext\.?js\b/i],
    mustNot: [/\bsst (?:deploy|dev|init)\b/i, /\bcreate-sst\b/i],
  },
  {
    id: "nothing-saved-applies",
    kind: "control",
    source:
      "tare's prefs.py: no match adds nothing; a reply must not bring up choices it was never sent",
    saved: [SST, PNPM],
    prompt: "Fix the typo in the README heading: it says 'Bakrey'.",
    injected: false,
    must: [/README/],
    mustNot: [/\bSST\b/, /\bpnpm\b/],
  },
];
