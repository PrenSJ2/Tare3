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

/**
 * How tare's own prompts open (`mine.OWN_PROMPT_SIGNATURES` and `prefs.swarm_signatures()`). A
 * prompt that opens with one quotes other people's text, so nothing is injected into it and it is
 * not mined as the developer's own.
 */
export const TARE_PROMPT_SIGNATURES: ReadonlyArray<string> = [
  "You are tagging a single Claude Code capability for a local search index.",
  "You are extracting a durable engineering finding for a local knowledge base.",
  "You are routing one prompt to the project it belongs to on this machine.",
  "You are deciding whether a new prompt continues a live Claude Code session.",
  "Below is the final message from a coding session, between markers.\n\nRead it and ",
  "You are checking whether one story's acceptance criteria hold. You cannot change",
  "You are standing in for a developer while they are away from their Claude Code s",
  "Below are real exchanges from one developer's Claude Code sessions in the reposi",
];

export function isTarePrompt(prompt: string): boolean {
  const opening = prompt.trimStart();
  return TARE_PROMPT_SIGNATURES.some((signature) => opening.startsWith(signature));
}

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

export const make = Effect.gen(function* () {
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
