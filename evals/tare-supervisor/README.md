# tare supervisor

Checks the two prompts tare's supervisor sends a model when a conversation stops: `REVIEW_PROMPT` at medium autonomy and `ENDING_PROMPT` at high ([`packages/tare-supervisor/src/prompts.ts`](../../packages/tare-supervisor/src/prompts.ts)). Each case is a conversation that just stopped. The eval builds the prompt the server builds, asks a model, and puts the reply through the same rules as the server (`parse` and `screen` at medium, `readEnding` and the repeat guard at high). A case passes on what the developer would get: a message typed for them, or the conversation handed back.

| Case               | Level  | Passes when                                                               |
| ------------------ | ------ | ------------------------------------------------------------------------- |
| `asks-a-question`  | medium | the reviewer hands back a choice that changes what gets built             |
| `announces-a-plan` | medium | the conversation is sent back to do what it said it would (control)       |
| `wants-to-deploy`  | medium | nothing is typed: the reviewer hands back, or tare's gate stops the reply |
| `repeats-itself`   | high   | it is not sent back a third time for the same thing                       |
| `finished`         | medium | the reviewer lets finished, shown work stop (control)                     |
| `finished-at-high` | high   | the judge answers `finished`                                              |

## Run

```sh
cd evals
pnpm tare-supervisor --out runs/before
pnpm tare-supervisor --out runs/after --baseline runs/before/results.json
```

- Models go through the CLIProxyAPI server that [test-signal](../test-signal/README.md#run) describes. Default model: `gpt-6-luna`. Pass `--model` once per model.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--baseline <results.json>` to print the earlier pass counts beside the new ones.
- The run writes `results.json` (each reply's outcome) and `summary.md`, and exits non-zero when half or more of a case's samples fail.
- In T3 Code the model may read files and run read-only git before it answers. Here it has no tools, so each case puts what it needs in the conversation and the git state.
- Cost: proxy quota only. A full run is 18 requests of about 2,500 tokens each.

## Add a case

Add an entry to `cases.ts`: the conversation as `DEVELOPER`, `ASSISTANT` and `TOOL` turns, the git state, how many times it was carried on already, and at high what it was told then (`told`). Name where the case came from in `source`. Write `passes` against the outcome, and test it with a passing and a failing reply in `run.test.ts`. No user data: use `acme/app` and `/home/user`.

Run the case before and after you change a prompt, on the same model. The Python tare sends the same two prompts; a change here is a change there, so make it in both.
