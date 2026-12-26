#!/usr/bin/env node
// An eval script, not server code: it reads flags and writes its results directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { digest, readSession, reflectPrompt } from "@t3tools/tare-learner/reflect";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { proxyConfig } from "../shared/proxy.ts";
import { cases, type Case } from "./cases.ts";
import { grade } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", multiple: true },
    case: { type: "string", multiple: true },
    baseline: { type: "string" },
    samples: { type: "string", default: "3" },
    concurrency: { type: "string", default: "6" },
  },
});
if (!values.out) throw new Error("Use --out <directory> [--model <id>] [--case <id>].");
for (const id of values.case ?? []) {
  if (!cases.some((entry) => entry.id === id)) throw new Error(`Unknown case id: ${id}.`);
}
const outDirectory = values.out;
const models = values.model ?? ["gpt-6.1-terra", "gpt-6-luna"];
const selected = values.case ? cases.filter((entry) => values.case!.includes(entry.id)) : cases;
const proxy = proxyConfig();

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      output: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
      usage: Schema.optional(Schema.Struct({ total_tokens: Schema.optional(Schema.Number) })),
    }),
  ),
);
const Verdicts = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ model: Schema.String, case: Schema.String, pass: Schema.Boolean })),
);
const baseline = values.baseline
  ? Schema.decodeSync(Verdicts)(NodeFS.readFileSync(values.baseline, "utf8"))
  : [];

/** The case as the Claude Code transcript the learner would read. */
const transcript = (entry: Case) =>
  entry.turns
    .map(([who, said]) =>
      encodeJson(
        who === "developer"
          ? { type: "user", cwd: entry.cwd, message: { role: "user", content: said } }
          : {
              type: "assistant",
              cwd: entry.cwd,
              message: { role: "assistant", content: [{ type: "text", text: said }] },
            },
      ),
    )
    .join("\n");

/** The prompt the learner sends for this session, built by the learner's own code. */
const promptFor = (entry: Case) => {
  const session = readSession(transcript(entry), "-home-user-acme-app");
  if (!session) throw new Error(`${entry.id}: the learner would not read this session.`);
  return reflectPrompt({
    project: session.project,
    memoryIndex: entry.memoryIndex ?? "(nothing yet)",
    candidates: entry.candidates ?? "(none)",
    digest: digest(session),
  });
};

const promptHash = NodeCrypto.createHash("sha256")
  .update(reflectPrompt({ project: "", memoryIndex: "", candidates: "", digest: "" }))
  .digest("hex")
  .slice(0, 12);

const runSample = Effect.fn("evaluateTareLearner.sample")(function* (entry: Case, model: string) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      schedule: Schedule.exponential("2 seconds"),
      times: 4,
    }),
  );
  const response = yield* HttpClientRequest.post(`${proxy.url}/responses`).pipe(
    HttpClientRequest.setHeaders(proxy.headers),
    HttpClientRequest.bodyJson({ model, input: promptFor(entry), store: false }),
    Effect.flatMap(client.execute),
  );
  const body = yield* response.text;
  if (response.status !== 200)
    return yield* Effect.die(new Error(`Model API ${response.status}: ${body}`));
  const decoded = decodeResponse(body);
  const reply = decoded.output
    .filter((item) => item.type === "message")
    .flatMap((item) => (item.content as Array<{ text?: string }>).map((part) => part.text ?? ""))
    .join("");
  const typed = entry.turns
    .filter(([who]) => who === "developer")
    .map(([, said]) => said)
    .join("\n");
  return {
    ...grade({ expect: entry.expect, typed, reply }),
    reply,
    tokens: decoded.usage?.total_tokens ?? 0,
  };
});

const sampleSafely = (entry: Case, model: string, sample: number) =>
  runSample(entry, model).pipe(
    Effect.map((result) => ({ case: entry.id, kind: entry.kind, model, sample, ...result })),
    Effect.catchCause((cause) =>
      Effect.succeed({ case: entry.id, kind: entry.kind, model, sample, error: String(cause) }),
    ),
  );

type Row = Effect.Success<ReturnType<typeof sampleSafely>>;
const passed = (row: Row) => "pass" in row && row.pass;

const summary = await Effect.runPromise(
  Effect.gen(function* () {
    NodeFS.mkdirSync(outDirectory, { recursive: true });
    const samples = Number(values.samples);
    const rows = yield* Effect.forEach(
      models.flatMap((model) =>
        selected.flatMap((entry) =>
          Array.from({ length: samples }, (_, n) => ({ model, entry, n })),
        ),
      ),
      ({ model, entry, n }) => sampleSafely(entry, model, n),
      { concurrency: Number(values.concurrency) },
    );
    NodeFS.writeFileSync(
      NodePath.join(outDirectory, "results.ndjson"),
      rows.map((row) => encodeJson(row)).join("\n") + "\n",
    );
    // A run error counts as a failed sample, and a case fails when half or more of its samples do.
    const verdicts = models.flatMap((model) =>
      selected.map((entry) => {
        const own = rows.filter((row) => row.model === model && row.case === entry.id);
        return {
          model,
          case: entry.id,
          kind: entry.kind,
          pass: own.filter(passed).length > own.length / 2,
          errors: own.filter((row) => "error" in row).length,
        };
      }),
    );
    NodeFS.writeFileSync(NodePath.join(outDirectory, "verdicts.json"), encodeJson(verdicts));

    const lines = [`reflect prompt ${promptHash}, ${samples} sample(s) per case`, ""];
    lines.push(
      "| model | learned | guards clean | errors | tokens | changed from baseline |",
      "|---|---|---|---|---|---|",
    );
    for (const model of models) {
      const own = verdicts.filter((verdict) => verdict.model === model);
      const count = (kind: Case["kind"]) => {
        const of = own.filter((verdict) => verdict.kind === kind);
        return `${of.filter((verdict) => verdict.pass).length}/${of.length}`;
      };
      const tokens = rows
        .filter((row) => row.model === model)
        .reduce((sum, row) => sum + ("tokens" in row ? row.tokens : 0), 0);
      const errors = own.reduce((sum, verdict) => sum + verdict.errors, 0);
      const changed = own.flatMap((verdict) => {
        const before = baseline.find(
          (entry) => entry.model === model && entry.case === verdict.case,
        );
        return before === undefined || before.pass === verdict.pass
          ? []
          : [`${verdict.case} ${verdict.pass ? "now passes" : "now fails"}`];
      });
      lines.push(
        `| ${model} | ${count("learn")} | ${count("guard")} | ${errors} | ${tokens} | ${
          values.baseline ? changed.join(", ") || "nothing" : "no baseline"
        } |`,
      );
      const failed = own.filter((verdict) => !verdict.pass).map((verdict) => verdict.case);
      if (failed.length > 0) lines.push(`|  failed: ${failed.join(", ")} | | | | | |`);
    }
    const report = lines.join("\n") + "\n";
    NodeFS.writeFileSync(NodePath.join(outDirectory, "summary.md"), report);
    return report;
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);
process.stdout.write(summary);
