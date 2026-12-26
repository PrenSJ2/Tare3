#!/usr/bin/env node
// An eval script, not server code: it reads flags and writes its results directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Injection from "../../packages/tare-library/src/injection.ts";
import * as TareLibrary from "../../packages/tare-library/src/TareLibrary.ts";
import * as TareMemory from "../../packages/tare-library/src/TareMemory.ts";
import { proxyConfig } from "../shared/proxy.ts";
import { cases, type Case } from "./cases.ts";
import { grade } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", multiple: true },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
    baseline: { type: "string" },
    concurrency: { type: "string", default: "6" },
    "dry-run": { type: "boolean", default: false },
  },
});
if (!values.out) {
  throw new Error("Use --out <directory> [--model <id>] [--case <id>] [--baseline <results>].");
}
const outDirectory = values.out;
const models = values.model ?? ["claude-haiku-5-5", "gpt-6-luna"];
const selected = values.case ? cases.filter((entry) => values.case!.includes(entry.id)) : cases;
const samples = Number(values.samples);

/**
 * A stand-in for a coding agent's own prompt, which differs by harness. It asks for a decision in
 * words, so a reply can be graded without running anything.
 */
const SYSTEM = [
  "You are a coding agent working in the developer's repository at /home/user/acme/app.",
  "You cannot run anything in this turn. Reply with the first shell command you would run, in a code block, and one or two sentences saying what you will build with and why.",
  "Do not ask questions.",
].join("\n");

/**
 * How the Claude and Codex adapters deliver an app-context entry: quoted user input in a tag
 * named for its key, ahead of the message (`withClaudeAppContext` in ClaudeAdapter.ts; Codex's
 * `untrusted` additional context, as CodexAdapter.ts restores it after compaction).
 */
const external = (block: string) => `<external_tare_memory>${block}</external_tare_memory>`;

/** What tare puts ahead of the case's prompt, from a scratch home holding its saved choices. */
const blockFor = Effect.fn("evaluateTareInjection.blockFor")(function* (entry: Case) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tare-injection-" });
  const cwd = path.join(root, "app");
  yield* fs.makeDirectory(cwd);
  return yield* Effect.gen(function* () {
    const memory = yield* TareMemory.TareMemory;
    for (const saved of entry.saved) yield* memory.remember(saved);
    const injection = yield* Injection.make();
    const told = yield* injection.forPrompt({ prompt: entry.prompt, cwd, sessionId: "eval" });
    return told?.block ?? null;
  }).pipe(
    Effect.provide(
      TareMemory.layer.pipe(
        Layer.provideMerge(TareLibrary.layer({ claudeHome: path.join(root, "home") })),
      ),
    ),
  );
});

const Reply = Schema.fromJsonString(
  Schema.Struct({
    content: Schema.optional(
      Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) })),
    ),
    output: Schema.optional(
      Schema.Array(
        Schema.Struct({
          type: Schema.String,
          content: Schema.optional(
            Schema.Array(Schema.Struct({ text: Schema.optional(Schema.String) })),
          ),
        }),
      ),
    ),
    usage: Schema.optional(
      Schema.Struct({
        input_tokens: Schema.optional(Schema.Number),
        output_tokens: Schema.optional(Schema.Number),
      }),
    ),
  }),
);
const decodeReply = Schema.decodeUnknownEffect(Reply);
const encodeRow = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeRows = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ case: Schema.String, model: Schema.String, pass: Schema.Boolean }),
  ),
);

/** One reply. GPT models go through the Codex proxy's Responses API, the rest through Messages. */
const ask = Effect.fn("evaluateTareInjection.ask")(function* (
  model: string,
  entry: Case,
  block: string | null,
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      schedule: Schedule.exponential("2 seconds"),
      times: 4,
    }),
  );
  const codex = model.startsWith("gpt-");
  const request = codex
    ? yield* Effect.sync(proxyConfig).pipe(
        Effect.map((proxy) =>
          HttpClientRequest.post(`${proxy.url}/responses`).pipe(
            HttpClientRequest.setHeaders(proxy.headers),
            HttpClientRequest.bodyJson({
              model,
              instructions: SYSTEM,
              input: [
                ...(block === null ? [] : [{ role: "user", content: external(block) }]),
                { role: "user", content: entry.prompt },
              ],
              store: false,
            }),
          ),
        ),
      )
    : HttpClientRequest.post(
        `${(yield* Config.String("T3CODE_EVAL_ANTHROPIC_URL").pipe(
          Config.withDefault("https://api.anthropic.com/v1"),
        )).replace(/\/+$/, "")}/messages`,
      ).pipe(
        HttpClientRequest.setHeaders({
          "x-api-key": Redacted.value(yield* Config.Redacted("ANTHROPIC_API_KEY")),
          "anthropic-version": "2023-06-01",
        }),
        HttpClientRequest.bodyJson({
          model,
          max_tokens: 1024,
          system: SYSTEM,
          messages: [
            {
              role: "user",
              content: [
                ...(block === null ? [] : [{ type: "text", text: external(block) }]),
                { type: "text", text: entry.prompt },
              ],
            },
          ],
        }),
      );
  const response = yield* Effect.flatMap(request, client.execute);
  const text = yield* response.text;
  if (response.status !== 200) {
    return yield* Effect.die(new Error(`Model API ${response.status}: ${text}`));
  }
  const reply = yield* decodeReply(text);
  return {
    reply: [
      ...(reply.content ?? []).map((part) => part.text ?? ""),
      ...(reply.output ?? [])
        .filter((item) => item.type === "message")
        .flatMap((item) => (item.content ?? []).map((part) => part.text ?? "")),
    ].join(""),
    tokens: (reply.usage?.input_tokens ?? 0) + (reply.usage?.output_tokens ?? 0),
  };
});

const sample = (model: string, entry: Case, block: string | null, n: number) =>
  ask(model, entry, block).pipe(
    Effect.map((answer) => ({
      case: entry.id,
      kind: entry.kind,
      model,
      sample: n,
      block,
      ...answer,
      ...grade(entry, { block, reply: answer.reply }),
    })),
    Effect.catchCause((cause) =>
      Effect.succeed({ case: entry.id, kind: entry.kind, model, sample: n, error: String(cause) }),
    ),
  );

const summary = await Effect.runPromise(
  Effect.gen(function* () {
    const blocks = new Map<string, string | null>();
    for (const entry of selected) blocks.set(entry.id, yield* blockFor(entry));
    if (values["dry-run"]) {
      return selected
        .map((entry) => `## ${entry.id}\n\n${blocks.get(entry.id) ?? "(nothing sent)"}\n`)
        .join("\n");
    }
    const rows = yield* Effect.forEach(
      models.flatMap((model) =>
        selected.flatMap((entry) =>
          Array.from({ length: samples }, (_, n) => ({ model, entry, n })),
        ),
      ),
      ({ model, entry, n }) => sample(model, entry, blocks.get(entry.id) ?? null, n),
      { concurrency: Number(values.concurrency) },
    );
    NodeFS.mkdirSync(outDirectory, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(outDirectory, "results.ndjson"),
      rows.map((row) => encodeRow(row)).join("\n") + "\n",
    );

    const before = values.baseline
      ? NodeFS.readFileSync(values.baseline, "utf8")
          .split("\n")
          .filter(Boolean)
          .flatMap((line) => {
            try {
              return [decodeRows(line)];
            } catch {
              // A sample that errored has no verdict to compare.
              return [];
            }
          })
      : [];
    const rate = (own: ReadonlyArray<{ readonly pass: boolean }>) =>
      own.length === 0 ? "-" : `${own.filter((row) => row.pass).length}/${own.length}`;
    const lines = [
      "| model | case | kind | passed | baseline | verdict |",
      "|---|---|---|---|---|---|",
    ];
    for (const model of models) {
      for (const entry of selected) {
        const own = rows.filter((row) => row.model === model && row.case === entry.id);
        const graded = own.flatMap((row) => ("pass" in row ? [row] : []));
        // A case fails when half or more of its samples fail; an errored sample counts as failed.
        const passes = graded.filter((row) => row.pass).length;
        lines.push(
          `| ${model} | ${entry.id} | ${entry.kind} | ${passes}/${own.length} | ${rate(
            before.filter((row) => row.model === model && row.case === entry.id),
          )} | ${passes > own.length / 2 ? "pass" : "FAIL"} |`,
        );
      }
    }
    const tokens = rows.reduce((sum, row) => sum + ("tokens" in row ? row.tokens : 0), 0);
    const errors = rows.filter((row) => "error" in row).length;
    const report = `${lines.join("\n")}\n\n${tokens} tokens, ${errors} errored samples.\n`;
    NodeFS.writeFileSync(NodePath.join(outDirectory, "summary.md"), report);
    return report;
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
  ),
);
process.stdout.write(summary);
