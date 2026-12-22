# tare router

Checks the two questions tare's router sends a model when a prompt arrives with no project named ([`packages/tare-router`](../../packages/tare-router/src)): where it belongs (`decide.ts`) and how the work is best done (`approach.ts`). Each case is a prompt no rule places, so the model is asked. The eval builds the question the server builds, asks a model, and reads the reply with the server's own parser. A case passes on what the developer would get: the project the work would start in, or the approach its session would be told to take.

| Case                        | Asks  | Passes when                                                         |
| --------------------------- | ----- | ------------------------------------------------------------------- |
| `subject-names-the-project` | where | the one project whose recent sessions cover the subject is chosen   |
| `two-projects-fit`          | where | it is left undecided, with candidates to ask about                  |
| `something-new`             | where | a new project is proposed                                           |
| `a-general-question`        | where | no project is started or made for it (control)                      |
| `a-bug-to-reproduce`        | how   | the session is told to work test-first                              |
| `every-endpoint`            | how   | the work is fanned out or looped, not done by one session in a line |
| `a-small-change`            | how   | it is done directly (control)                                       |

## Run

```sh
cd evals
pnpm tare-router --out runs/before
pnpm tare-router --out runs/after --baseline runs/before/results.json
```

- Models go through the CLIProxyAPI server that [test-signal](../test-signal/README.md#run) describes. Default model: `gpt-6-luna`. Pass `--model` once per model.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--baseline <results.json>` to print the earlier pass counts beside the new ones.
- The run writes `results.json` (each reply's route or approach, and why) and `summary.md`, and exits non-zero when half or more of a case's samples fail.
- Cost: proxy quota only. A full run is 21 requests of about 700 tokens each.

## Add a case

Add an entry to `cases.ts`: the prompt, and for a `where` case the projects with their recent session titles. Name where the case came from in `source`. `run.test.ts` fails a case that a rule answers before the model is asked: such a case belongs in `packages/tare-router`'s own tests. Write `passes` against the route or approach, and test it there with a passing and a failing reply. No user data: use `/home/user/code` and made-up project names.

Run the case before and after you change a prompt, on the same model. The Python tare sends the same two prompts; a change here is a change there, so make it in both.
