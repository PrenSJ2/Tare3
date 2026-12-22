/**
 * Project feedback as a memory file in Claude Code's own format (`reflect.write_feedback`). Claude
 * Code loads the folder itself, so this is written with no review step and never over a file.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous hash keeps rendering a memory file pure.
import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { indexAdd } from "./memoryIndex.ts";
import { writeNew } from "./state.ts";
import { flat, head, type Json, slug, strip, text } from "./text.ts";

/** `receipts.evidence_hash`: so a later edit to the stored quote shows. */
const evidenceHash = (quote: string) =>
  NodeCrypto.createHash("sha256").update(quote, "utf8").digest("hex").slice(0, 16);

export const renderFeedback = (input: {
  readonly name: string;
  readonly description: string;
  readonly rule: string;
  readonly why: string;
  readonly how: string;
  readonly quote: string;
  readonly source: string;
}) => {
  const body = [input.rule, ""];
  if (input.why) body.push(`**Why:** ${input.why}`);
  if (input.how) body.push(`**How to apply:** ${input.how}`);
  if (input.quote) body.push(`\n> Evidence: “${input.quote}”`);
  body.push(`\n_Learned by tare from session ${input.source}._`);
  const front = [
    `name: ${input.name}`,
    `description: ${input.description}`,
    "metadata:",
    "  type: feedback",
    "  learned-by: tare",
    `  source: session ${input.source}`,
    ...(input.quote ? [`  evidence_sha: ${evidenceHash(input.quote)}`] : []),
  ].join("\n");
  return `---\n${front}\n---\n\n${strip(body.join("\n"))}\n`;
};

/** The memory's file stem when it was written; null when there is nothing to write or it exists. */
export const writeFeedback = Effect.fn("TareLearner.writeFeedback")(function* (
  folder: string,
  item: Json,
  source: string,
) {
  const path = yield* Path.Path;
  const name = slug(item.name);
  const rule = flat(item.rule);
  // On a file system that ignores case, `memory.md` is the folder's own `MEMORY.md`.
  if (!name || !rule || name === "memory") return null;
  const description = head(flat(text(item.description) || rule), 200);
  const written = yield* writeNew(
    path.join(folder, `${name}.md`),
    renderFeedback({
      name,
      description,
      rule,
      why: flat(item.why),
      how: flat(item.how),
      quote: head(flat(item.quote), 300),
      source,
    }),
  );
  if (!written) return null;
  yield* indexAdd(folder, name, description);
  return name;
});
