# tare in Tare3 conversations

This page explains how tare, the Python tools in `~/.local/bin/tare` and the `swarm` hooks, works inside a
Tare3 Claude conversation. It covers what reaches a conversation unchanged, what Tare3 adds, and what
is still missing.

## What reaches a Tare3 conversation unchanged

The Claude adapter (`apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts`) runs each
conversation through the Claude Agent SDK. It leaves `settingSources` unset, so the SDK loads the
user, project and local settings, just as the `claude` CLI does. The SDK also runs under the
developer's own home, so everything tare installs in `~/.claude` applies:

| tare behaviour                                                             | Reaches a Tare3 conversation? | Why                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SessionStart` hooks (`tare hookline`, `swarm-autonomy`)                   | Yes                           | User hooks in `~/.claude/settings.json` load. The hookline's stdout becomes `additionalContext`, so the attention line (`tare memory: N memory proposal(s) …`) and the shelved-capabilities line reach the model. Without the hook, Tare3 sends the attention line itself ("Memory in a turn"). |
| Memory injection per prompt (`tare prompt-hook`, `UserPromptSubmit`)       | No: Tare3 does it             | The hook loads and does nothing, because Tare3 sets `SWARM_SUPERVISOR=1` on its Claude processes. Tare3 sends the block itself ("Memory in a turn").                                                                                                                                            |
| `CLAUDE.md`, the auto-memory `MEMORY.md`, and skills in `~/.claude/skills` | Yes                           | The `claude_code` system prompt preset is kept, and Tare3 only appends to it.                                                                                                                                                                                                                   |
| Guard hook (`tare guard-hook`, `PreToolUse`)                               | Yes                           | User hook. Without it, Tare3's own guard refuses the same calls ("Memory in a turn").                                                                                                                                                                                                           |
| Autonomy `Stop` / `PreToolUse` / `UserPromptSubmit` hooks                  | No: Tare3 does it             | The hooks load, and `Stop` and `PreToolUse` do nothing under `SWARM_SUPERVISOR=1`; Tare3's supervisor answers the stop instead ("Who carries a conversation on"). `SessionStart` still joins the session to the dial.                                                                           |
| Transcript the learner reads                                               | Yes                           | The SDK writes `~/.claude/projects/<cwd slug>/<session id>.jsonl`. Tare3 sets the session id itself (`sessionId: nativeThreadId`), and the conversation's provider thread stores it as `nativeThreadRef.nativeId`. That is the same file tare's learner and `tare` session tools read.          |
| `statusLine`                                                               | No (not applicable)           | Tare3 has no terminal status line. The UI control below shows the level instead.                                                                                                                                                                                                                |

There are four exceptions:

- **A custom Claude home turns the Python hooks off.** If the Claude provider is configured with a
  home path (or `CLAUDE_CONFIG_DIR`), the SDK reads that home's `settings.json` instead of the
  developer's, so none of tare's hooks run. The memory block and the supervisor are Tare3's, so
  they reach such a conversation all the same. The attention line and the memory guard do not when
  tare's hooks are installed in the default home: Tare3 cannot tell that this conversation runs
  none of them and stands down for it (see "Who does the job").
- **Tool approvals are T3's.** Hooks that return `ask` or `deny` (the guard hook) are honoured by
  the SDK. Tools the hooks allow still go through T3's runtime mode (see the mapping below).
- **Reopened processes.** When T3 starts a fresh Claude process for an existing conversation, it
  resumes the same session id, so the transcript and the panel membership carry over. If the SDK
  forks to a new session id, the new id is not joined to the dial until the next `SessionStart`
  (which joins it, because `TARE_PANEL_SESSION` is set again).
- **Plan mode.** The `Stop` hook still fires, but in plan mode the model can only plan, so carrying
  on only adds to the plan.

These rows were checked against the code paths above. The env, scope and session-id plumbing is
covered by `apps/server/src/tare/TareThreads.test.ts`. The autonomy state round trip was run against
the real Python hook in a scratch `SWARM_HOME`, in both directions and against both halves of the
scoped dial. A state written by TypeScript for two projects read back as `high` for one and `normal`
for the other under the scoped Python, and as `high` for both under the installed Python that has no
scoping — the fallback described below. `swarm.autonomy_hook SessionStart` with `TARE_PANEL_SESSION`
and `TARE_PANEL_SCOPE` set joined the session to the dial under its project, and TypeScript read
that level back. A session the unscoped hook joined reads as the dial's, not a project's.

## Memory in a turn

Tare3 puts saved knowledge ahead of a message itself, with no Python, and on more than Claude. The
code is `packages/tare-library/src/injection.ts` (what applies, and how the block reads) and three
contributors under `apps/server/src/tare/contributors/`.

- **`memoryContext`** matches the message against saved preferences and findings, as
  `tare prompt-hook` does: literal terms, never a relevance score, and nothing when nothing
  matches. What applies is sent as the app-context entry `tare_memory` and recorded in
  `<home>/tare/injections.jsonl`, which the Library's inject counts read.
- **`attentionNotice`** sends one line, `tare_attention`, when proposals wait, this repository's
  saved facts rest on files that changed, or entries are past review.
- **`memoryGuard`** refuses a Claude session that writes under `<home>/brain` or runs one of the
  developer's decision commands: accepting, rejecting or revising a proposal, and confirming,
  archiving or forgetting an entry. It fails open.

Both entries travel as per-turn app context, so they reach the model as quoted input in an
`<external_tare_memory>` or `<external_tare_attention>` tag ahead of the message. The adapters send
an entry once per conversation and again when its text changes. A slash-command turn carries no
app context, so its entries wait for the next turn.

| Provider                                   | Memory and attention line  | Guard                    |
| ------------------------------------------ | -------------------------- | ------------------------ |
| Claude                                     | Yes                        | Yes                      |
| Codex                                      | Yes, marked untrusted      | No: no pre-tool question |
| ACP agents, including Kiro and fx          | Yes                        | No                       |
| Cursor, OpenCode, Muse, Pi and Antigravity | No: no app context is read | No                       |

Where nothing is injected, an agent can still look memory up with T3's MCP tools. Codex treats app
context as untrusted input, so how well it follows a saved choice is measured by
`evals/tare-memory-injection`, not assumed. Only Claude asks before a tool runs. On every other
provider a proposal is still the only way into memory through T3's tools, but nothing stops a shell
command that writes the brain's files.

**What differs from the Python.**

- A project-scoped entry applies when the conversation's folder or its main repository is named
  in the entry's `projects`. The Python tries only the folder's own name, so a worktree missed
  everything saved for its repository. A project's title in Tare3 is not tried.
- The block's last line names the `tare_propose_memory` tool where the Python names its
  `propose --contests` command, and the guard's reason does the same.
- The supervisor's carry-on message (`[autonomy -- speaking for the developer …]`) is never
  matched, as a model call made for autonomy is not in the Python.
- The session id in the log is the Claude session id on a Claude conversation, and
  `t3:<thread id>` elsewhere.
- The attention count is kept for five minutes while tare's files are unchanged, because the
  out-of-date count asks git. A steer of a conversation that works in its project's own folder is
  not told the folder: it gets the memory block from the folder its last turn started in, and no
  attention line.

**Who does the job.** `apps/server/src/tare/TareEngine.ts` records which areas are native;
injection and the supervisor both are. With both native, Tare3 sets `SWARM_SUPERVISOR=1` on every
Claude process it starts. The Python `prompt-hook` and the autonomy `Stop` and `PreToolUse` hooks
read that variable and do nothing, so the memory block and carrying on are Tare3's on Claude too,
whether or not the hooks are registered. `hookline` and `guard-hook` do not read it: while either
is registered in `<home>/settings.json`, the attention line or the memory guard stands down for a
Claude conversation, so nothing is said twice. Other providers run no hooks, so Tare3 always does
the job there. `TARE3_PYTHON_HOOKS=1` on the server leaves everything to the Python.

## Autonomy: one source of truth

tare's autonomy lives in `<claude home>/swarm/autonomy.json` (`SWARM_HOME` overrides the home). The
file is the only source of truth. Tare3 keeps no copy of its own. It reads and writes the file the way
tare's console does:

- Every Claude process Tare3 starts gets `TARE_PANEL_SESSION=<session id>`,
  `TARE_PANEL_SCOPE=<project id>` and `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP=60`. The first and last are
  the same values as the console's terminals (`term.start`). tare's `SessionStart` hook therefore
  adds the conversation to `panel_sessions` and its project to `panel_scopes`, so the conversation
  follows **its project's dial** (`panel_levels[project]`). With `high`, it is carried on in the
  same conversation rather than by a detached supervisor.
- A conversation an agent started for itself (a subagent, a delegated task, a workflow step) does
  not follow the dial. Its process gets `TARE_PANEL_SESSION` and `TARE_PANEL_SCOPE` blank, so even
  ones the server inherited can neither join it to the panel nor lend it a project's level, and it
  stays at `normal` (`followsAutonomyDial` in `apps/server/src/tare/TareThreads.ts`).
- The UI control (web: the thread header; mobile: the thread title menu; all three: "Set autonomy"
  in the command palette) shows the conversation's effective level, which is `level_for(session)` in Python and `sessionAutonomy` in
  `packages/tare-library/src/autonomy.ts`. Setting it moves that project's dial and joins the
  conversation's session to the panel under the project, which is what the console's `set_autonomy`
  does without a project.
- If a conversation sets its own level with `/autonomy`, that level wins until the next
  `SessionStart` clears it. The UI says so.
- The control appears where something carries the conversation on: Tare3's own supervisor (any
  provider), or tare's autonomy hook among the `Stop` hooks in `~/.claude/settings.json` (Claude
  only). Child conversations stay at `normal` and show none (`tareAutonomyApplies`).

### Who carries a conversation on

One of two things answers a stop, never both, and `TareEngine.runs` decides which. Tare3's
supervisor (`apps/server/src/tare/TareSupervisor.ts`) acts on every provider. On Claude the Python
`Stop` hook may still be registered, and stands aside because the process carries
`SWARM_SUPERVISOR=1`. With `TARE3_PYTHON_HOOKS=1` the supervisor does nothing and the hook carries
Claude conversations on; other providers are then not carried on at all.

The supervisor runs the same rules as the Python (`packages/tare-supervisor`) and asks the same two
prompts through tare's model: a reviewer at `medium`, the ending judge at `high`. What differs is
how the conversation hears the answer. The hook blocks the stop; the supervisor sends the next
message into the thread as `system`, under the header
`[autonomy -- speaking for the developer while they are away]`, queued behind anything running so
it never steers a run the developer started.

- **What it leaves alone.** A run that did not complete (interrupted, failed, out of usage), a
  thread waiting on an approval or a question, one with background work or subagents still running,
  and any thread that does not follow the dial. Those stops are someone else's to answer.
- **The count is in memory.** How many times in a row a thread was carried on is not written down,
  so a server restart starts it at zero and the limit of 25 counts from there. A message the
  developer types, an interrupt, or the dial at `normal` resets it.
- **The record is tare's.** Every decision is one line in `<claude home>/swarm/supervisor.jsonl`,
  in the Python's shape, under the session `t3:<thread id>`; `swarm autonomy` reads it. The control
  shows the last of them (`tareAutonomy.decisions`), which is the only place a hand-back's reason
  appears: nothing is posted into the thread when the supervisor lets it stop.
- **`high` has no production screen**, as in the Python: the judge may send a thread on to push or
  deploy. `medium` hands back any instruction that would reach production. While `high` carries a
  Claude thread on, its Bash calls go through `inTabDenied`
  (`contributors/autonomyGuard.ts`), which refuses an `rm -r` of the home folder or the disk.
- **Agents may lower the dial, never raise it** (`tare_autonomy_set`), so a carried-on agent cannot
  give itself more room.

**Why the level is per project, not per conversation.** tare has two kinds of level. A session's
own level (`levels[session]`, what `/autonomy` sets) is cleared on every `SessionStart`, and an own
`high` spawns a detached supervisor outside Tare3, so it cannot hold a level that survives a
restart. The dial can, and it is keyed by a scope the UI names: Tare3 passes the conversation's
project id as `TARE_PANEL_SCOPE`, `SessionStart` records it in `panel_scopes[session]`, and the
`Stop` hook reads `panel_levels[project]`. A conversation is still keyed by its session id; the
project is a tag on it, which is what keeps keepgoing's footgun shut — a `claude` opened in that
directory by hand is in neither dict and is `normal`, however the project's dial is set. Turning the
dial for the project you are watching leaves every other project where it was.

A level that is per _conversation_ rather than per project would still need a change to tare's
Python, and nothing asks for one: a project is the unit the developer watches.

**The unscoped dial, and older tare.** `panel_level` is still written alongside every scoped level,
because a tare that predates `panel_levels` reads only that key and a scoped-only write would move
the control while the hooks kept honouring the level before it. Nothing with a project reads
`panel_level`: falling back to it would hand whichever project was turned up last to every project
nobody has touched. It reaches only sessions with no project — tare's own console terminals, and
Tare3 conversations whose process started before `TARE_PANEL_SCOPE` existed. tare's console dial is
therefore still global; scoping it is a larger change in tare and is not part of this.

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

## Learning from conversations

Tare3 runs tare's learn pass itself (`apps/server/src/tare/TareLearner.ts`), every two hours and
never two at once, over the same home and the same state files as the Python `tare learn`. Two
schedulers over one `reflect.json` would read each session twice, so Tare3 stands down while the
Python timer is installed (`com.tare.learn.plist` or `tare-learn.timer`) and the Library's Learning
page says so. `tare learn --uninstall` removes the timer and hands the job to Tare3. The first pass
waits five minutes after the server starts, so a short-lived server never begins one.

Several Tare3 servers can share one home (the desktop app beside a dev server), and each would find
the same pass due at the same moment. A pass therefore first creates `swarm/learn.tare3.claim` with
its server's pid and removes it when it ends; a server that finds a live claim skips the pass. A
claim whose process is gone, or that is more than four hours old, is taken over.

The pass reads only Claude Code transcripts, the `.jsonl` files under `<claude home>/projects`. A
Tare3 Claude conversation writes one there (see the table above), so it is learned from. Conversations
with other providers (Codex, Cursor and the rest) write no such file and are not read in this
version, and a project is known to the learner only once it has a Claude transcript.

What the pass leaves for the developer shows in Needs you through one more decisions source,
`tare-learning:decisions`: a row per lesson (a rule for the global `CLAUDE.md`) and per skill draft,
each with an accept action and a Review action that opens Learning. Project feedback and findings
harvested from fix commits are written without review, as the Python does.
