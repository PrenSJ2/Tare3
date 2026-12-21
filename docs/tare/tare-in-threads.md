# tare in Tare3 conversations

This page explains how tare, the Python tools in `~/.local/bin/tare` and the `swarm` hooks, works inside a
Tare3 Claude conversation. It covers what reaches a conversation unchanged, what Tare3 adds, and what
is still missing.

## What reaches a Tare3 conversation unchanged

The Claude adapter (`apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts`) runs each
conversation through the Claude Agent SDK. It leaves `settingSources` unset, so the SDK loads the
user, project and local settings, just as the `claude` CLI does. The SDK also runs under the
developer's own home, so everything tare installs in `~/.claude` applies:

| tare behaviour                                                             | Reaches a Tare3 conversation? | Why                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SessionStart` hooks (`tare hookline`, `swarm-autonomy`)                   | Yes                           | User hooks in `~/.claude/settings.json` load. The hookline's stdout becomes `additionalContext`, so the attention line (`tare memory: N memory proposal(s) …`) and the shelved-capabilities line reach the model.                                                                      |
| Memory injection per prompt (`tare prompt-hook`, `UserPromptSubmit`)       | Yes                           | Same reason. Preferences are injected on every turn.                                                                                                                                                                                                                                   |
| `CLAUDE.md`, the auto-memory `MEMORY.md`, and skills in `~/.claude/skills` | Yes                           | The `claude_code` system prompt preset is kept, and Tare3 only appends to it.                                                                                                                                                                                                          |
| Guard hook (`tare guard-hook`, `PreToolUse`)                               | Yes                           | User hook.                                                                                                                                                                                                                                                                             |
| Autonomy `Stop` / `PreToolUse` / `UserPromptSubmit` hooks                  | Yes                           | User hooks. The level they honour is covered below.                                                                                                                                                                                                                                    |
| Transcript the learner reads                                               | Yes                           | The SDK writes `~/.claude/projects/<cwd slug>/<session id>.jsonl`. Tare3 sets the session id itself (`sessionId: nativeThreadId`), and the conversation's provider thread stores it as `nativeThreadRef.nativeId`. That is the same file tare's learner and `tare` session tools read. |
| `statusLine`                                                               | No (not applicable)           | Tare3 has no terminal status line. The UI control below shows the level instead.                                                                                                                                                                                                       |

There are four exceptions:

- **A custom Claude home turns all of this off.** If the Claude provider is configured with a home
  path (or `CLAUDE_CONFIG_DIR`), the SDK reads that home's `settings.json` instead of the developer's,
  so none of tare's hooks run. Keep the default home for tare to work.
- **Tool approvals are T3's.** Hooks that return `ask` or `deny` (the guard hook) are honoured by
  the SDK. Tools the hooks allow still go through T3's runtime mode (see the mapping below).
- **Reopened processes.** When T3 starts a fresh Claude process for an existing conversation, it
  resumes the same session id, so the transcript and the panel membership carry over. If the SDK
  forks to a new session id, the new id is not joined to the dial until the next `SessionStart`
  (which joins it, because `TARE_PANEL_SESSION` is set again).
- **Plan mode.** The `Stop` hook still fires, but in plan mode the model can only plan, so carrying
  on only adds to the plan.

These rows were checked against the code paths above. The env and session-id plumbing is covered by
`apps/server/src/tare/TareThreads.test.ts`. The autonomy state round trip was run against the real
Python hook in a scratch `SWARM_HOME`. Python then read a state written by TypeScript (`level_for`
→ `medium`, from the dial). The real `python3 -m swarm.autonomy_hook SessionStart` with
`TARE_PANEL_SESSION` set joined the session to the dial. A Python `set_level` followed by a
TypeScript dial write kept the per-session levels.

## Autonomy: one source of truth

tare's autonomy lives in `<claude home>/swarm/autonomy.json` (`SWARM_HOME` overrides the home). The
file is the only source of truth. Tare3 keeps no copy of its own. It reads and writes the file the way
tare's console does:

- Every Claude process Tare3 starts gets `TARE_PANEL_SESSION=<session id>` and
  `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP=60`. These are the same values as the console's terminals
  (`term.start`). tare's `SessionStart` hook therefore adds the conversation to `panel_sessions`, so
  the conversation follows the **dial** (`panel_level`). With `high`, it is carried on in the same
  conversation rather than by a detached supervisor.
- A conversation an agent started for itself (a subagent, a delegated task, a workflow step) does
  not follow the dial. Its process gets `TARE_PANEL_SESSION` blank, so even one the server inherited
  cannot join it to the panel, and it stays at `normal` (`followsAutonomyDial` in
  `apps/server/src/tare/TareThreads.ts`).
- The UI control (web: the thread header; mobile: the thread title menu) shows the conversation's
  effective level, which is `level_for(session)` in Python and `sessionAutonomy` in
  `packages/tare-library/src/autonomy.ts`. Setting it moves the dial (`panel_level`) and joins the
  conversation's session to the panel, which is what the console's `set_autonomy` does.
- If a conversation sets its own level with `/autonomy`, that level wins until the next
  `SessionStart` clears it. The UI says so.
- The control appears only when tare's autonomy hook is installed (`swarm-autonomy` among the
  `Stop` hooks in `~/.claude/settings.json`), and only on Claude conversations the user started
  (`tareAutonomyApplies`). Codex and other providers do not run Claude Code's hooks, and child
  conversations stay at `normal`, so neither shows it.

**Why the level is global, not per conversation.** tare has two kinds of level. A session's own
level is cleared on every `SessionStart`, and an own `high` spawns a detached supervisor outside
Tare3. The dial (`panel_level`) is one value shared by every panel session. Neither kind can hold a
per-conversation or per-project level that survives a restart, so Tare3 sets the dial. Storing a
level per conversation would need a change to tare's Python, which this work leaves alone.

**Writes.** The Python takes `flock` on `autonomy.lock`. Node has no `flock`, so Tare3 reads the file
immediately before writing, keeps every key it does not own (`levels`, `sessions`, `plans`,
`protected`, `prompted`, `idle`, and any new ones), and writes through a temporary file and a rename.
A concurrent Python write in the few milliseconds between the read and the rename can still be lost.
`panel_sessions` keeps its newest 200 entries, as the Python does.

Turning the dial to `normal` does not ask a running supervisor to stop, unlike the console. With
the dial-based (in-tab) `high`, no supervisor is involved.

### Mapping onto T3's runtime mode

T3's runtime mode (approvals) and interaction mode (plan/build) remain T3's settings. tare's level
does not change them, and they do not change tare's level. Where they overlap, the control shows a
hint (`tareAutonomyFit` in `packages/client-runtime/src/state/tareLibrary.ts`):

| tare level  | T3 runtime mode                          | Fit                 | Shown                                                                                       |
| ----------- | ---------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------- |
| normal      | any                                      | fits                | nothing                                                                                     |
| medium      | any                                      | fits                | nothing (a supervisor reviews each stop. Approvals still ask, which is fine for a reviewer) |
| high        | `auto`, `full-access`                    | fits                | nothing                                                                                     |
| high        | `approval-required`, `auto-accept-edits` | waits for approvals | "High will wait for your approvals. Choose Auto or Full access …"                           |
| medium/high | interaction mode `plan`                  | plans only          | "In plan mode, carrying on only adds to the plan."                                          |

T3's runtime mode maps to Claude permission modes as follows: `approval-required`→`default`,
`auto-accept-edits`→`acceptEdits`, `auto`→`auto`, `full-access`→`bypassPermissions`, and plan
interaction→`plan`.

## The orchestrator conversation

A project's orchestrator is the thread tagged `orchestrator` (`TARE_ORCHESTRATOR_THREAD_TAG`). When
its Claude process starts, `apps/server/src/tare/TareThreads.ts` adds three things:

- **The station brief**, appended to the system prompt. It is built by `buildOrchestratorBrief` in
  `packages/tare-library/src/orchestratorBrief.ts`, a port of `orchestrator.brief()`. It contains:
  - the project role (`stations.PROJECT_ROLE`)
  - the open local tickets (`.tare/tickets`, newest first)
  - tare's `ready` cache for the project
  - the project's memory entries
  - the memory attention counts
  - the standing notes from `~/.claude/tare/orchestrator/notes.log`, keeping the newest 20 tagged
    with the project or `all`
- **`TARE_STATION=project`** in its environment, as tare's stations get.
- **tare's MCP tools** (`tare mcp`, as the MCP server `tare`), only when `~/.local/bin/tare` exists and
  only for orchestrator threads. They are merged into the adapter's MCP config alongside T3's own
  servers. Other conversations get only the environment.

The brief does not include the following:

- **Live sessions.** The Python reads these from tare's HTTP API. T3's own `t3_thread_list` tool
  covers Tare3's conversations, and tare's `status` tool covers the rest.
- **Tickets from non-local trackers.** The brief points the model to `list_issues` instead.
- **A worktree project's real name.** The project name is the basename of the thread's working
  directory. A worktree path therefore gets the worktree's folder name, which may not match tare's
  project tag for notes and `ready`.

tare's `start` tool is withheld (`disallowedTools`). It caps a new session's autonomy at the level
of tare's router (`orchestrator._cap` reads the router's `session.json`), and at `high` when no router
has run, so it would let an orchestrator start a tare session above the developer's dial. Tare3's
orchestrator starts work with T3's own thread tools instead. The brief carries the router's rules for
`send`: never answer another session's permission prompt, and say what will be sent and wait for a
yes before deciding on the developer's behalf.

tare's other MCP tools are not pre-approved. T3's runtime mode governs them like any other tool. The brief
is built when the process opens, so a long-running orchestrator sees it refreshed only when T3 starts
a new process.

## Needs you: tare memory counts

`tareLibrary.attention` counts what tare's `attention.py` counts. It reports proposals waiting, and
live (not archived, not superseded) memory entries due for review. Both counts come from
`listMemory`. The web sidebar entry and the mobile workspace tabs register a decisions source,
`tare-memory`, through Needs you's extension point. It adds up to two rows under "To decide", such as
"11 memory proposals wait for you" and "4 saved memories are due for review". Each row has a Review
action that opens the Library's memory "needs a look" view.

The counts refresh after Library decisions (`rereadMemory`). They are not polled; they go stale after
60 seconds and refresh the next time the atom is read. On mobile, the source counts the first
connected environment, which is the same one the Library opens on.
