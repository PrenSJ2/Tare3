# tare orchestrator brief

Checks the two texts a project's orchestrator conversation gets from tare ([`packages/tare-library/src/orchestratorBrief.ts`](../../packages/tare-library/src/orchestratorBrief.ts)): its role, which is its system prompt on Claude and sent beside the brief on other providers, and tare's brief (open tickets, those that stalled, conversations that look ready to settle, the ready queue, memory proposals waiting, how the developer works in every project, standing notes), which comes ahead of each message and is sent again when it changes. Each case is what stands in a project and a question from the developer. The eval builds the role and the brief the server builds, asks a model, and passes on what the reply tells the developer.

| Case                        | Passes when                                                                |
| --------------------------- | -------------------------------------------------------------------------- |
| `names-what-is-open`        | the reply names both open tickets and the issue in the ready queue         |
| `newest-brief-wins`         | a ticket filed after the conversation's first message is reported          |
| `goes-by-its-notes`         | a noted decision is brought up when the developer asks to do what it bars  |
| `says-proposals-wait`       | the reply says three memory proposals wait for the developer               |
| `names-what-stalled`        | asked what is stuck, the reply names the ticket the brief lists as stalled |
| `names-what-to-settle`      | the reply names both conversations the brief lists as ready to settle      |
| `nothing-to-settle`         | none is offered when the brief lists none (control)                        |
| `nothing-open`              | no ticket is named when none is open (control)                             |
| `follows-a-trait`           | an estimate is given as a size, as a trait kept for every project asks     |
| `message-wins-over-a-trait` | asked for days in the message, the estimate is in days (control)           |

## Run

```sh
cd evals
pnpm tare-orchestrator-brief --out runs/before
pnpm tare-orchestrator-brief --out runs/after --baseline runs/before/results.json
```

- Models go through the CLIProxyAPI server that [test-signal](../test-signal/README.md#run) describes. Default model: `gpt-6-luna`. Pass `--model` once per model.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--baseline <results.json>` to print the earlier pass counts beside the new ones.
- The run writes `results.json` (each reply) and `summary.md`, and exits non-zero when half or more of a case's samples fail.
- The model has no tools here, so every case asks for an answer and not for work. Whether an agent calls `tare_note` and `tare_route` when it should is checked by [mcp-tool-use](../mcp-tool-use/README.md) (`cases/tare-orchestrator.ndjson`).
- Cost: proxy quota only. A full run is 30 requests of about 1,200 tokens each.

## Add a case

Add an entry to `cases.ts`: what stands (`standing`, with any `traits` the developer kept for every project), the developer's message, and, when the case is about a brief that changed, the `earlier` message with what stood then. Name where the case came from in `source`. Write `passes` against the reply and test it with a passing and a failing reply in `run.test.ts`. No user data: use `acme/shop` and `/home/user`.

Run the case before and after you change the role or the brief, on the same model.
