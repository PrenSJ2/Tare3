import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as Store from "./store.ts";
import * as Tag from "./tag.ts";
import { run, tempHome } from "./testing.ts";

describe("tagAll", () => {
  it.effect("keeps each tag as it is made and never asks twice for one description", () =>
    run(
      Effect.gen(function* () {
        const db = yield* Store.open(yield* tempHome);
        db.exec(`
          INSERT INTO nodes (id, kind, name, desc_raw) VALUES
            ('skill:a', 'skill', 'a', 'Does a thing.'),
            ('skill:b', 'skill', 'b', 'Does another thing.'),
            ('skill:silent', 'skill', 'silent', '');
        `);
        const asked: string[] = [];
        const ask: Tag.Ask = (prompt) => {
          asked.push(prompt);
          return prompt.includes("Capability name: b\n")
            ? Effect.die("the model call was interrupted")
            : Effect.succeedSome({
                purpose_line: "Does a thing.",
                when_to_use: "When x.",
                tags: ["a", "b"],
              });
        };

        const interrupted = yield* Effect.exit(Tag.tagAll(db, ask));
        expect(interrupted._tag).toBe("Failure");
        expect(asked[0]).toBe(Tag.tagPrompt("a", "Does a thing."));
        const tagged = db
          .prepare("SELECT purpose_line, tags, tag_source, content_hash FROM nodes WHERE id = ?")
          .get("skill:a");
        expect({ ...tagged }).toEqual({
          purpose_line: "Does a thing.",
          tags: "a, b",
          tag_source: "claude",
          content_hash: Tag.contentHash("a", "Does a thing."),
        });

        const second = yield* Tag.tagAll(db, () => Effect.succeedNone);
        expect(second).toEqual({ tagged: 0, cached: 1, failed: 1 });
        expect(asked).toHaveLength(2);
      }),
    ),
  );
});
