/**
 * Project feedback as a memory file in Claude Code's own format (`reflect.write_feedback`). Claude
 * Code loads the folder itself, so this is written with no review step and never over a file.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous hash keeps rendering a memory file pure.
import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { indexAdd } from "./memoryIndex.ts";
import { flat, head, type Json, slug, text } from "./text.ts";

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
  return `---\n${front}\n---\n\n${body.join("\n").trim()}\n`;
};

/** The memory's file stem when it was written; null when there is nothing to write or it exists. */
export const writeFeedback = Effect.fn("TareLearner.writeFeedback")(function* (
  folder: string,
  item: Json,
  source: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const name = slug(item.name);
  const rule = flat(item.rule);
  if (!name || !rule) return null;
  const file = path.join(folder, `${name}.md`);
  if (yield* fs.exists(file)) return null;
  const description = head(flat(text(item.description) || rule), 200);
  yield* fs.makeDirectory(folder, { recursive: true });
  // `wx`: a memory Claude Code wrote since the check above is kept, and the write fails.
  yield* fs.writeFileString(
    file,
    renderFeedback({
      name,
      description,
      rule,
      why: flat(item.why),
      how: flat(item.how),
      quote: head(flat(item.quote), 300),
      source,
    }),
    { flag: "wx" },
  );
  yield* indexAdd(folder, name, description);
  return name;
});
