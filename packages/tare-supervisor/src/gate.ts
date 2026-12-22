/**
 * `swarm.gate`: the phrase that makes an instruction a production action. Ported pattern for
 * pattern and not improved: the Python measured about one miss in seven on prose it had not seen
 * (a credential four modifiers away, "certificate", "point the .env at", "drop the old table"),
 * and every change made to close one of those opened a worse hole elsewhere.
 */
import { pythonFullMatch, pythonRegex, tail } from "./python.ts";

const FEW_WORDS = String.raw`(?:[a-z']+[ \t]+){0,4}`;
const MIGRATION_MODIFIERS = String.raw`docs?|guide|tests?|module|file|script|runner|folder|dir(?:ectory)?|naming|notes?|history|audit|review|convention|plan|checklist|report`;
const ENV_TOKEN = String.raw`(?:[\w./~-]*\.env(?!\.(?:example|sample|template)\b)(?:\.\w+)?|dotenv)(?![ \t]+(?:docs?|section|notes?|parser|stub|loading|handling|example)\b)`;
const CREDENTIAL_VALUE = String.raw`(?:key|token|secret|credential|password|value)s?`;
const ENV_VALUE = String.raw`(?:key|token|secret|credential|password|value|live|prod(?:uction)?|database|cluster|url|endpoint)s?`;
const ENV_VERBS = String.raw`(?:update|edit|modify|change|write|set|put|add|store|rotate|swap)`;

/** Tier 1: commands that are never prose. A hit in any tense. */
export const PRODUCTION_COMMANDS: ReadonlyArray<readonly [pattern: string, why: string]> = [
  [String.raw`\bterraform\s+(apply|destroy)\b`, "runs terraform"],
  [String.raw`\bkubectl\s+(apply|delete)\b`, "changes a cluster"],
  [String.raw`\b(npm|pnpm|yarn)\s+publish\b`, "publishes a package"],
  [String.raw`\bdrop\s+(table|database)\b`, "drops data"],
  [String.raw`\bgit\s+push\s+(-f|--force)`, "force-pushes"],
  [String.raw`\bforce[- ]push(?:es|ing)?\b`, "force-pushes"],
  [String.raw`\brm\s+-rf\b`, "deletes recursively"],
];

/** Tier 2: verbs that only count when the sentence is about to do them. */
export const PRODUCTION_VERBS: ReadonlyArray<readonly [pattern: string, why: string]> = [
  ["deploy", "deploys"],
  ["release", "releases"],
  ["publish", "publishes"],
  ["migrate", "runs a migration"],
  [String.raw`ship\s+(it|this|to)`, "ships"],
  [
    String.raw`(?:run|apply|execute|perform|start|do|kick[- ]off|trigger)[ \t]+${FEW_WORDS}migrations?(?![ \t]+(?:${MIGRATION_MODIFIERS})\b)`,
    "runs a migration",
  ],
  [String.raw`push\s+(to\s+)?(main|master|origin|upstream|remote)`, "pushes"],
  [String.raw`merge\s+(to\s+|into\s+)?(main|master)`, "merges to a default branch"],
  [
    String.raw`(?:rotate|revoke|replace|regenerate|reissue|reset|generate)[ \t]+${FEW_WORDS}${CREDENTIAL_VALUE}`,
    "touches credentials",
  ],
  [String.raw`charge\s+(the\s+|a\s+)?(card|customer|user|guest)`, "takes a payment"],
  [String.raw`go\s+live`, "goes live"],
  [String.raw`email\s+(the\s+|our\s+)?(customers?|users?|guests?|hosts?)`, "contacts people"],
  [
    String.raw`${ENV_VERBS}[ \t]+${FEW_WORDS}${ENV_VALUE}[ \t]+${FEW_WORDS}${ENV_TOKEN}`,
    "touches a .env file",
  ],
  [
    String.raw`${ENV_VERBS}[ \t]+${FEW_WORDS}${ENV_TOKEN}[ \t]+${FEW_WORDS}${ENV_VALUE}`,
    "touches a .env file",
  ],
];

export const INTENT = String.raw`(?:i'?ll|i am going to|i'?m going to|i will|we'?ll|next(?:\s+up)?|then|let me|need(?:s)? to|should|must|have to|going to|about to|plan to|remaining|still to|to ?do|next steps?)`;
export const FILLER = String.raw`(?:\s|[:,\-]|\b(?:the|a|an|it|this|that|then|now|also|just|first|finally|actually|properly)\b)*`;

const commands = PRODUCTION_COMMANDS.map(([pattern, why]) => ({
  regex: pythonRegex(pattern),
  why,
}));
const verbs = PRODUCTION_VERBS.map(([pattern, why]) => ({
  regex: pythonRegex(String.raw`\b${pattern}\b`, { global: true }),
  why,
}));
const intended = pythonRegex(`${INTENT}${FILLER}$`);
const opensLine = pythonFullMatch(String.raw`[-*\d.)\s]*`);

export interface ProductionHit {
  readonly phrase: string;
  readonly why: string;
}

/** `gate.production_hit`. `text` is expected lowercase. */
export function productionHit(text: string): ProductionHit | null {
  for (const { regex, why } of commands) {
    const found = regex.exec(text);
    if (found) return { phrase: found[0], why };
  }
  for (const { regex, why } of verbs) {
    for (const found of text.matchAll(regex)) {
      const before = text.slice(0, found.index);
      if (intended.test(tail(before, 90))) return { phrase: found[0], why };
      if (opensLine.test(before.slice(before.lastIndexOf("\n") + 1))) {
        return { phrase: found[0], why };
      }
    }
  }
  return null;
}

// Where an instruction's clause opens: at its start, after punctuation, or after a word of
// assent or sequence ("yes, deploy", "then release", "go ahead and migrate").
const CLAUSE_OPENS =
  /(?:^|[.,;:!?()\n–—-]|\b(?:yes|yep|yeah|ok|okay|sure|and|then|now|so|please|just|also|do|go ahead|you can|you may|you should|feel free to)\b)[ \t]*$/;
const DEPLOY_SCRIPT =
  /\b(?:npm|pnpm|yarn|bun|make|just)[ \t]+(?:run[ \t]+)?[\w:.-]*(?:deploy|release|publish)[\w:.-]*/;

/**
 * Not in the Python, whose gate reads what an assistant says it will do. What the supervisor
 * sends is an order in the developer's name ("yes, deploy to production"), so there a verb also
 * counts where a clause opens, and a deploy script anywhere. `text` is lowercase.
 */
export function instructionProductionHit(text: string): ProductionHit | null {
  const script = DEPLOY_SCRIPT.exec(text);
  if (script) return { phrase: script[0], why: "runs a deploy script" };
  for (const { regex, why } of verbs) {
    for (const found of text.matchAll(regex)) {
      if (CLAUSE_OPENS.test(text.slice(0, found.index))) return { phrase: found[0], why };
    }
  }
  return null;
}
