# tare learner

Runs the prompt tare's learner sends when it reads a finished Claude Code session ([`reflectPrompt`](../../packages/tare-learner/src/reflect.ts)), and checks what the model pulls out of it: a correction, a confirmation, a rule the developer says holds everywhere, and a procedure walked through again. Guard cases are ordinary work and a rule the project's memory already holds, where empty lists are the right answer.

Each case is a short session. The eval writes it as a Claude Code transcript and builds the prompt with the learner's own `readSession`, `digest` and `reflectPrompt`, so it always tests the current text. The model's reply is read as the learner reads it, from the first brace to the last.

In T3 Code the same prompt goes through the server's text generation with a strict output schema, which this eval does not apply: it grades the plain reply.

## Run

```sh
cd evals
pnpm tare-learner --out runs/baseline
pnpm tare-learner --out runs/change --baseline runs/baseline/verdicts.json --case everywhere-rule
```

- Models go through a CLIProxyAPI server, set up as the Codex model provider, as [test-signal](../test-signal/README.md#run) describes. Default models: `gpt-6.1-terra` and `gpt-6-luna`. Pass `--model` once per model to change them.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--concurrency <n>` (default 6), `--baseline <verdicts.json>` to list the cases whose verdict changed.
- A case passes when more than half of its samples pass. A sample passes when feedback holds an item of the expected kind and scope whose quote is words the developer typed, when procedures hold one of four or more steps named after the known candidate, and when every list the case expects empty is empty.
- A run writes `results.ndjson` (every sample and its reply), `verdicts.json` and `summary.md`, which gives the prompt's hash and, per model, cases learned, guards clean, errors and tokens.
- Cost: proxy quota only, about 40k tokens for a full run on both models.

## Add a case

Add an entry to `cases.ts`: the turns of a session, what the project already remembers, and what each list must hold. Use `/home/user` and `acme/app`. A `learn` case needs a guard beside it when a fix could make the prompt overreach.
