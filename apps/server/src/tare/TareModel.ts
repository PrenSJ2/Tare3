/**
 * The one way tare asks a model a question outside a conversation. A call that fails, times out
 * or answers out of shape yields nothing, and nothing downstream guesses from that.
 */
import type {
  StructuredGenerationInput,
  StructuredOutputSchema,
} from "@t3tools/provider-core/server/textGeneration";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

export interface TareModelQuestion<S extends StructuredOutputSchema> {
  /** How `prompt` opens, kept from the Python so its hooks and tare's miner still know the call. */
  readonly signature: string;
  readonly prompt: string;
  readonly schema: S;
  readonly cwd: string;
  /** Let the model read `cwd` to answer. */
  readonly readOnlyTools?: boolean;
  readonly timeout: NonNullable<StructuredGenerationInput<S>["responseTimeout"]>;
}

export class TareModel extends Context.Service<
  TareModel,
  {
    readonly ask: <S extends StructuredOutputSchema>(
      question: TareModelQuestion<S>,
    ) => Effect.Effect<Option.Option<S["Type"]>>;
  }
>()("t3/tare/TareModel") {}

const make = Effect.gen(function* () {
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serverSettings = yield* ServerSettings.ServerSettingsService;

  const ask = Effect.fn("TareModel.ask")(
    function* <S extends StructuredOutputSchema>(question: TareModelQuestion<S>) {
      if (!question.prompt.trimStart().startsWith(question.signature)) {
        yield* Effect.logWarning("tare prompt does not open with its signature", {
          signature: question.signature,
        });
        return Option.none<S["Type"]>();
      }
      const settings = yield* serverSettings.getSettings;
      const answer = yield* textGeneration.generateStructured({
        cwd: question.cwd,
        prompt: question.prompt,
        outputSchema: question.schema,
        modelSelection: settings.textGenerationModelSelection,
        responseTimeout: question.timeout,
        quiet: true,
        readOnlyTools: question.readOnlyTools,
      });
      return Option.some<S["Type"]>(answer);
    },
    (effect, question) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("tare model call failed", {
            signature: question.signature,
            cause,
          }).pipe(Effect.as(Option.none())),
        ),
      ),
  );

  return TareModel.of({ ask });
});

export const layer = Layer.effect(TareModel, make);
