# tare you

Runs the prompt tare's You pass sends when it reads what the developer typed in several projects ([`youPrompt`](../../packages/tare-learner/src/you.ts)), and checks what the pass would then propose as a trait: a habit three sessions in at least two projects show, quoted from each. Guard cases hold a habit one project shows, two working folders of one repository, a habit only the assistant states, a habit only the supervisor's stand-in message states, a trait memory already holds, and ordinary work. There the pass must propose nothing.

Each case is a few short sessions. The eval writes each as a Claude Code transcript and reads it with the pass's own `readTypedSession`, builds the prompt with `youPrompt`, and grades the reply with `readTraits`, which checks every quote against what the developer typed in that project. So the eval grades the outcome, not the raw reply: a quote nobody typed fails a `learn` case and is harmless in a guard. The pass also drops a trait whose words overlap one memory already holds; the eval does not, so `already-known` grades the model alone.

In T3 Code the same prompt goes through the server's text generation with a strict output schema, which this eval does not apply: it grades the plain reply. A project's name here is its folder's name; the server asks git.

## Run

```sh
cd evals
pnpm tare-you --out runs/baseline
pnpm tare-you --out runs/change --baseline runs/baseline/results.json --case two-projects
```

- Models go through a CLIProxyAPI server, set up as the Codex model provider, as [test-signal](../test-signal/README.md#run) describes. Default model: `gpt-6-luna`. Pass `--model` once per model to change it.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--baseline <results.json>` to show the earlier score beside each case.
- A case passes when more than half of its samples pass. A `learn` sample passes when the pass would propose exactly one trait, of the expected kind, with a checked quote from each named project. A `guard` sample passes when it would propose none.
- A run writes `results.json` (every sample, what it would propose and why it failed) and `summary.md`.
- Cost: proxy quota only, about 25k tokens for a full run on one model.

## Add a case

Add an entry to `cases.ts`: the sessions, each with the folder it ran in, what memory already holds, any lead kept from an earlier pass, and the trait expected. Use `/home/user` and `acme/app`. A `learn` case needs a guard beside it when a fix could make the prompt overreach.
