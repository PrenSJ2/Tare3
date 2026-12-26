import { it as effectIt } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { decodeJsonReply, fromRunner, type Request } from "./textGenerationOperations.ts";

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateStructured", () => {
  effectIt.effect(
    "sends the caller's prompt as written and reads the checkout within the caller's limit",
    () =>
      Effect.gen(function* () {
        const requests: Array<Pick<Request<Schema.Top>, "prompt" | "quiet" | "investigate">> = [];
        const textGeneration = fromRunner("test", (request) => {
          requests.push({
            prompt: request.prompt,
            quiet: request.quiet,
            investigate: request.investigate,
          });
          return decodeJsonReply(request, "test", '{"verdict":"done"}');
        });
        const question = {
          cwd: "/repo",
          prompt: "Is it done?",
          outputSchema: Schema.Struct({ verdict: Schema.String }),
          modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
          quiet: true,
        };
        const answers = yield* Effect.all([
          textGeneration.generateStructured(question),
          textGeneration.generateStructured({
            ...question,
            readOnlyTools: true,
            responseTimeout: "150 seconds",
          }),
        ]);
        expect(answers).toEqual([{ verdict: "done" }, { verdict: "done" }]);
        expect(requests).toEqual([
          { prompt: "Is it done?", quiet: true, investigate: undefined },
          {
            prompt: "Is it done?",
            quiet: true,
            investigate: { timeoutMs: 150_000, projectCwd: "/repo" },
          },
        ]);
      }),
  );
});

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});
