// Eval-only helper: it reads flags and writes its results directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { proxyConfig } from "./proxy.ts";

const decodeResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      output: Schema.Array(
        Schema.Struct({
          type: Schema.String,
          content: Schema.optional(
            Schema.Array(Schema.Struct({ text: Schema.optional(Schema.String) })),
          ),
        }),
      ),
      usage: Schema.optional(Schema.Struct({ total_tokens: Schema.optional(Schema.Number) })),
    }),
  ),
);
const decodeBaseline = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ id: Schema.String, model: Schema.String, passed: Schema.Boolean }),
    ),
  ),
);
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** A case fails when half or more of its samples fail. */
export const hasPassingMajority = (result: { readonly passed: number; readonly samples: number }) =>
  result.passed * 2 > result.samples;

/** What one sample sends: the text, and the system prompt when the code under test has one. */
export interface Asked {
  /** One message, or the conversation so far ending on the message to answer. */
  readonly input:
    | string
    | ReadonlyArray<{ readonly role: "user" | "assistant"; readonly content: string }>;
  readonly instructions?: string;
}

/**
 * Runs each case `--samples` times on each `--model` through the CLIProxyAPI server, grades every
 * reply with `grade`, and writes `results.json` and `summary.md` to `--out`. Flags: `--out`,
 * `--model` (repeatable), `--case` (repeatable), `--samples`, `--baseline <results.json>`.
 */
export async function sampleRun<C extends { readonly id: string }>(options: {
  readonly cases: ReadonlyArray<C>;
  readonly asks: (entry: C) => Asked;
  /** The graded outcome of one reply; its other fields are kept in `results.json`. */
  readonly grade: (
    entry: C,
    reply: string,
  ) => { readonly passed: boolean } & Record<string, unknown>;
}) {
  const { values } = NodeUtil.parseArgs({
    options: {
      out: { type: "string" },
      model: { type: "string", multiple: true },
      baseline: { type: "string" },
      case: { type: "string", multiple: true },
      samples: { type: "string", default: "3" },
    },
  });
  if (!values.out) throw new Error("Use --out <directory> [--model <id>] [--case <id>].");
  const outDirectory = values.out;
  const models = values.model ?? ["gpt-6-luna"];
  const samples = Number(values.samples);
  const wanted = values.case;
  const selected = wanted
    ? options.cases.filter((entry) => wanted.includes(entry.id))
    : options.cases;
  const proxy = proxyConfig();

  const ask = Effect.fn("evals.sampleRun.ask")(function* (model: string, asked: Asked) {
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.retryTransient({
        retryOn: "errors-and-responses",
        schedule: Schedule.exponential("2 seconds"),
        times: 4,
      }),
    );
    const response = yield* HttpClientRequest.post(`${proxy.url}/responses`).pipe(
      HttpClientRequest.setHeaders(proxy.headers),
      HttpClientRequest.bodyJson({
        model,
        input: asked.input,
        ...(asked.instructions === undefined ? {} : { instructions: asked.instructions }),
        reasoning: { effort: "low" },
        store: false,
      }),
      Effect.flatMap(client.execute),
    );
    const text = yield* response.text;
    if (response.status !== 200)
      return yield* Effect.die(new Error(`Model API ${response.status}: ${text}`));
    const decoded = decodeResponse(text);
    return {
      reply: decoded.output
        .filter((item) => item.type === "message")
        .flatMap((item) => (item.content ?? []).map((part) => part.text ?? ""))
        .join(""),
      tokens: decoded.usage?.total_tokens ?? 0,
    };
  });

  const sample = (entry: C, model: string, n: number) =>
    ask(model, options.asks(entry)).pipe(
      Effect.map(({ reply, tokens }) => ({
        id: entry.id,
        model,
        sample: n,
        ...options.grade(entry, reply),
        tokens,
      })),
      // A run error counts as a failed sample.
      Effect.catchCause((cause) =>
        Effect.succeed({
          id: entry.id,
          model,
          sample: n,
          passed: false,
          error: String(cause),
          tokens: 0,
        }),
      ),
    );

  const report = await Effect.runPromise(
    Effect.gen(function* () {
      const previous = values.baseline
        ? decodeBaseline(NodeFS.readFileSync(values.baseline, "utf8"))
        : [];
      const rows = yield* Effect.forEach(
        models.flatMap((model) =>
          selected.flatMap((entry) =>
            Array.from({ length: samples }, (_, n) => ({ model, entry, n: n + 1 })),
          ),
        ),
        ({ model, entry, n }) => sample(entry, model, n),
        { concurrency: 4 },
      );
      NodeFS.mkdirSync(outDirectory, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(outDirectory, "results.json"), encode(rows));

      const lines = ["| model | case | passed | baseline | tokens |", "|---|---|---|---|---|"];
      let failed = false;
      for (const model of models) {
        for (const entry of selected) {
          const own = rows.filter((row) => row.model === model && row.id === entry.id);
          const passed = own.filter((row) => row.passed).length;
          const prior = previous.filter((row) => row.model === model && row.id === entry.id);
          const tokens = own.reduce((sum, row) => sum + row.tokens, 0);
          if (!hasPassingMajority({ passed, samples: own.length })) failed = true;
          lines.push(
            `| ${model} | ${entry.id} | ${passed}/${own.length} | ${
              prior.length === 0
                ? ""
                : `${prior.filter((row) => row.passed).length}/${prior.length}`
            } | ${tokens} |`,
          );
        }
      }
      const summary = lines.join("\n") + "\n";
      NodeFS.writeFileSync(NodePath.join(outDirectory, "summary.md"), summary);
      return { summary, failed };
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  );
  process.stdout.write(report.summary);
  if (report.failed) process.exitCode = 1;
}
