import { describe, expect, it } from "@effect/vitest";
import { TextGenerationError } from "@t3tools/contracts/git";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import { isTarePrompt, REVIEW_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as TareModel from "./TareModel.ts";

const SIGNATURE = REVIEW_PROMPT_SIGNATURE;
const Verdict = Schema.Struct({ verdict: Schema.String });
const selection = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "writer-model" };

type Sent = Omit<TextGenerationOperations.Request<Schema.Top>, "outputSchema">;

/** tare's model behind a runner that replies with `reply`'s text, as a provider's CLI would. */
const modelWith = (reply: (sent: Sent) => Effect.Effect<string, TextGenerationError>) =>
  Effect.service(TareModel.TareModel).pipe(
    Effect.provide(
      TareModel.layer.pipe(
        Layer.provide(
          Layer.merge(
            Layer.succeed(
              TextGeneration.TextGeneration,
              TextGenerationOperations.fromRunner("Test", (request) => {
                const { outputSchema: _, ...sent } = request;
                return reply(sent).pipe(
                  Effect.flatMap((text) =>
                    TextGenerationOperations.decodeJsonReply(request, "Test", text),
                  ),
                );
              }),
            ),
            ServerSettings.layerTest({ textGenerationModelSelection: selection }),
          ),
        ),
      ),
    ),
  );

const question = {
  signature: SIGNATURE,
  prompt: `${SIGNATURE}ession.\n\nThe last message: done.`,
  schema: Verdict,
  cwd: "/repo",
  timeout: "150 seconds",
} as const;

describe("TareModel", () => {
  it.effect("asks quietly with the writer model and hands back the decoded answer", () =>
    Effect.gen(function* () {
      const sent: Array<Sent> = [];
      const model = yield* modelWith((input) => {
        sent.push(input);
        return Effect.succeed('{"verdict":"done"}');
      });
      expect(yield* model.ask({ ...question, readOnlyTools: true })).toEqual(
        Option.some({ verdict: "done" }),
      );
      expect(sent).toEqual([
        {
          operation: "generateStructured",
          cwd: "/repo",
          prompt: question.prompt,
          // The setting, with the defaults settings give a selection.
          modelSelection: expect.objectContaining(selection),
          responseTimeout: "150 seconds",
          quiet: true,
          investigate: { timeoutMs: 150_000, projectCwd: "/repo" },
        },
      ]);
    }),
  );

  it.effect("answers nothing when the call fails, answers out of shape, or is not tare's", () =>
    Effect.gen(function* () {
      // What a provider with no text generation (Kiro, fx) answers.
      const unsupported = yield* modelWith(() =>
        Effect.fail(
          new TextGenerationError({
            operation: "generateStructured",
            detail: "Kiro does not provide application text generation.",
          }),
        ),
      );
      expect(yield* unsupported.ask(question)).toEqual(Option.none());

      const offShape = yield* modelWith(() => Effect.succeed('{"verdict":3}'));
      expect(yield* offShape.ask(question)).toEqual(Option.none());

      let asked = 0;
      const unsigned = yield* modelWith(() => {
        asked += 1;
        return Effect.succeed('{"verdict":"done"}');
      });
      expect(yield* unsigned.ask({ ...question, prompt: "Is it done?" })).toEqual(Option.none());
      expect(asked).toBe(0);
    }),
  );

  it("knows a prompt tare wrote from one a person wrote", () => {
    expect(isTarePrompt(`\n  ${question.prompt}`)).toBe(true);
    expect(isTarePrompt("You are standing in for me, so be careful.")).toBe(false);
  });
});
