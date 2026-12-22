#!/usr/bin/env node
// An eval script, not server code: it reads flags and writes its results directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { conversation } from "@t3tools/tare-supervisor/conversation";
import { historyLines } from "@t3tools/tare-supervisor/ending";
import { endingPrompt, reviewPrompt } from "@t3tools/tare-supervisor/prompts";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { proxyConfig } from "../shared/proxy.ts";
import { cases, type Case } from "./cases.ts";
import { endingOutcome, hasPassingMajority, reviewOutcome } from "./grade.ts";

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
const selected = values.case ? cases.filter((entry) => values.case!.includes(entry.id)) : cases;
const proxy = proxyConfig();

const decodeResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      output: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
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

/** The prompt the server sends for this stop. The eval's model has no tools to check with. */
const promptFor = (entry: Case) => {
  const { opening, tail } = conversation(entry.turns);
  return entry.level === "medium"
    ? reviewPrompt({
        repo: "app",
        level: "medium",
        profile: "",
        opening,
        git: entry.git,
        plan: "",
        tail,
        round: entry.continues,
      })
    : endingPrompt({
        project: "app",
        round: entry.continues + 1,
        transcript: "",
        profile: "",
        opening,
        state: entry.git,
        tail,
        history: historyLines(entry.told ?? []),
        agenda: "",
      });
};

const ask = Effect.fn("tareSupervisorEval.ask")(function* (model: string, prompt: string) {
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
      input: prompt,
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
      .flatMap((item) => (item.content as Array<{ text?: string }>).map((part) => part.text ?? ""))
      .join(""),
    tokens: decoded.usage?.total_tokens ?? 0,
  };
});

const sample = (entry: Case, model: string, n: number) =>
  ask(model, promptFor(entry)).pipe(
    Effect.map(({ reply, tokens }) => {
      const outcome =
        entry.level === "medium"
          ? reviewOutcome(reply, entry.continues)
          : endingOutcome(reply, entry.continues, entry.told ?? []);
      return { id: entry.id, model, sample: n, passed: entry.passes(outcome), ...outcome, tokens };
    }),
    // A run error counts as a failed sample.
    Effect.catchCause((cause) =>
      Effect.succeed({ id: entry.id, model, sample: n, passed: false, error: String(cause) }),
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
        const tokens = own.reduce((sum, row) => sum + ("tokens" in row ? row.tokens : 0), 0);
        if (!hasPassingMajority({ passed, samples: own.length })) failed = true;
        lines.push(
          `| ${model} | ${entry.id} | ${passed}/${own.length} | ${
            prior.length === 0 ? "" : `${prior.filter((row) => row.passed).length}/${prior.length}`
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
