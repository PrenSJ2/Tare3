# tare memory injection

Checks that a model follows a saved choice tare puts ahead of a prompt, and that the prompt wins when it says otherwise.

Each case saves choices in a scratch tare home. tare's own code (`packages/tare-library/src/injection.ts`) then decides what is sent for the prompt and how the block reads, so the eval always tests the current matching and wording. The block reaches the model the way the Claude and Codex adapters deliver app context: as quoted user input in an `<external_tare_memory>` tag ahead of the message. Codex marks such input untrusted, so adherence there is measured here, not assumed.

The system prompt is a stand-in for a coding agent's own, which differs by harness. It asks for the first command and the stack in words, so a reply is graded without running anything. The eval does not cover tools, a long conversation, or a harness's own instructions competing with the block.

## Run

```sh
cd evals
pnpm tare-memory-injection --case follows-a-saved-tool-choice --samples 1 --out runs/check
pnpm tare-memory-injection --out runs/injection
pnpm tare-memory-injection --out runs/injection-new --baseline runs/injection/results.ndjson
```

- Models: `claude-haiku-5-5` and `gpt-6-luna` by default. Pass `--model` once per model to change them.

  | Model               | Reached through                             |
  | ------------------- | ------------------------------------------- |
  | `claude-haiku-5-5`  | Messages API, `ANTHROPIC_API_KEY`           |
  | `claude-sonnet-5-5` | Messages API, `ANTHROPIC_API_KEY`           |
  | `gpt-6-luna`        | The Codex proxy's Responses API (see below) |
  | `gpt-6.1-terra`     | The Codex proxy's Responses API             |

- `ANTHROPIC_API_KEY` in the repo root `.env` pays for Claude models. `T3CODE_EVAL_ANTHROPIC_URL` (optional) sends those calls to another Messages API endpoint.
- `gpt-*` models go through a CLIProxyAPI server set up as the Codex model provider, as [test-signal](../test-signal/README.md) describes.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--concurrency <n>` (default 6), `--baseline <results.ndjson>` (adds the earlier pass rate beside each case), and `--dry-run` (prints what tare sends for each case, no model calls and no key).
- A run writes `results.ndjson` (one row per sample, with the block sent, the reply and each miss) and `summary.md`. A case fails when half or more of its samples fail. Compare against a baseline on the same model.
- Cost: five cases at three samples on two models is 30 short calls, about 20k tokens.

## Add a case

Add an entry to `cases.ts`: the `saved` choices, the `prompt`, whether tare should send anything (`injected`), and the `must` and `mustNot` patterns for the reply. Name where the case came from in `source`. A `bad` case reproduces a wrong reply, a `guard` protects a right one, and a `control` is ordinary work where nothing saved applies.

When you change the block's wording in `injection.ts`, run the eval before and after and compare with `--baseline`.
