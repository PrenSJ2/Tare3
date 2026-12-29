# tare in Tare3 conversations

tare began as Python tools installed beside Claude Code: the `tare` command, the `swarm` hooks in
`~/.claude/settings.json`, and an MCP server for its orchestrator. Tare3 now does tare's jobs itself,
in `apps/server/src/tare` and the `packages/tare-*` packages, on every provider that can take them.
It reads and writes the same files in the same home (`TARE_HOME`, else `~/.claude`), so a Python
install beside it keeps working, and the two never do one job twice.

This page says who does each job, what a conversation gets on which provider, and where Tare3
differs from the Python on purpose.

## Who does each job

| Job                                               | In Tare3                                                             | The Python, if it is installed                                                                         |
| ------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Saved knowledge ahead of a prompt                 | `memoryContext` ("Memory in a turn")                                 | `tare prompt-hook` loads and does nothing: Tare3's Claude processes carry `SWARM_SUPERVISOR=1`.        |
| The attention line, the shelved-capabilities line | `attentionNotice`, `capabilityNotice`                                | `tare hookline` still runs on Claude while it is registered, and Tare3 stands down there.              |
| Refusing writes to memory                         | `memoryGuard`                                                        | `tare guard-hook`, the same way.                                                                       |
| Carrying a stopped conversation on                | `TareSupervisor` ("Who carries a conversation on")                   | The autonomy `Stop` and `PreToolUse` hooks do nothing under `SWARM_SUPERVISOR=1`.                      |
| Learning from finished conversations              | `TareLearner` ("Learning from conversations")                        | Tare3 stands down while the Python timer is installed.                                                 |
| The orchestrator: role, brief, notes, routing     | `TareThreads`, `orchestratorBrief`, `TareOrchestrator`, `TareRouter` | Nothing of it is started. `tare mcp` and `swarm route` read and write the same files when run by hand. |

A Claude conversation still loads what any Claude Code session loads from the home, because the
Claude adapter leaves `settingSources` unset: `CLAUDE.md`, the auto-memory `MEMORY.md`, skills, and
the hooks in `settings.json`. It also writes the transcript the learner reads,
`<home>/projects/<cwd slug>/<session id>.jsonl`, under a session id Tare3 chooses and stores as the
provider thread's `nativeThreadRef.nativeId`. Other providers load none of that; what they get is
what Tare3 sends.

Four things follow from Claude loading the home:

- **A custom Claude home turns the Python hooks off.** If the Claude provider is configured with a
  home path (or `CLAUDE_CONFIG_DIR`), the SDK reads that home's `settings.json`, so none of tare's
  hooks run. The memory block and the supervisor are Tare3's and reach such a conversation all the
  same. The attention line and the memory guard do not while tare's hooks are installed in the
  default home: Tare3 cannot tell that this conversation runs none of them, and stands down for it
  (see "Who does the job").
- **Tool approvals are T3's.** The SDK honours a hook that returns `ask` or `deny`. Tools the hooks
  allow still go through T3's runtime mode (see the mapping below).
- **Reopened processes.** A fresh Claude process for an existing conversation resumes the same
  session id, so the transcript and the panel membership carry over. If the SDK forks to a new
  session id, the new id joins the dial at its next `SessionStart`.
- **Plan mode.** A conversation in plan mode can only plan, so carrying it on only adds to the plan.

## Memory in a turn

Tare3 puts saved knowledge ahead of a message itself, with no Python, and on more than Claude. The
code is `packages/tare-library/src/injection.ts` (what applies, and how the block reads) and three
contributors under `apps/server/src/tare/contributors/`.

- **`memoryContext`** matches the message against saved preferences and findings, as
  `tare prompt-hook` does: literal terms, never a relevance score, and nothing when nothing
  matches. What applies is sent as the app-context entry `tare_memory` and recorded in
  `<home>/tare/injections.jsonl`, which the Library's inject counts read.
- **`attentionNotice`** sends one line, `tare_attention`, when proposals wait on the developer,
  this repository's saved facts rest on files that changed, or entries are past review.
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

**Three conversations save a thing; nobody is asked.** A proposal is one sighting. Raising the
same finding or preference again from another conversation merges into the pending card, and the
card's sightings are the distinct sources among its rows (`raisedIn` in
`packages/tare-library/src/TareLibrary.ts`). `TareMemoryKeeper` runs on the scheduler whenever
`proposals.jsonl` changes size, so it also sees what the Python tare proposes, and keeps every
pending finding or preference with `TARE_MEMORY_SIGHTINGS` sightings through the same path a
developer's keep takes, marking the decision `auto`. Below that count a card is listed in the
Library with its count and can be kept by hand, but is counted nowhere: not in Needs you, the
attention line, the orchestrator's brief or `tare_learning_status`. Some cards are never kept
unasked and always count as waiting (`heldBack` in `packages/tare-library/src/autoKeep.ts`):
contests and supersedes, which change what is already saved; one whose text holds a secret or
addresses its reader as instructions; one that states something its evidence does not show; one
that looks like an existing entry; one that says what an entry archived in the last 14 days said,
whoever archived it. Nothing records when an entry was archived and the Python's files have no key
for it, so that age is the archived file's last write. Lessons, skill drafts, project feedback and traits follow the
same count, each kept in its own state file (below). Two limits: a Tare3 thread's `t3:<thread>`
source and its Claude session id count as two conversations when both raise one thing, and the
Python tare neither counts nor keeps, so a card only it raised is one sighting.

**Saved duplicates are merged once a day, and only tare's own.** With nobody clicking Keep, two
rows that say one thing can both be saved: the duplicate check runs when a proposal is filed, so
it misses rows the Python filed and rows filed side by side. `TareMemoryTidy` runs
`TareLibrary.tidy` at most once a day per home (`<home>/tare/tidy.tare3.json` holds the last run,
so a restart or a second server does not repeat it). It asks no model. Two active entries are one
when they are the same kind, apply in the same scope, projects and tools, share 85% of the shorter
claim's words and neither forbids what the other asks (`planMerges` in
`packages/tare-library/src/tidy.ts`). The one that stays is the more used, then the older; it
gains the other's evidence line and links, or its terms for a preference, and its claim is never
rewritten. The other is archived through `TareLibrary.archive`, so the Library's Archived filter
shows it with the reason and Restore brings it back. An entry is only archived or written if its
keep was `auto` and its file has not been written since: one the developer saved, edited or
restored is theirs, and can only be what a duplicate is merged into, unchanged. Each merge
appends the entry's own decision again with `tidied_at`, `merged_with` and the reason. That adds
no proposal and no decision status, so the Python reads the same accepted decision it already had.

**A project's findings are also kept in its repository.** The brain stays the one store every
reader uses, the Python included. `packages/tare-library/src/repoMemory.ts` copies each live
finding saved for exactly one project to `<main checkout>/.tare/memory/<name>.md`, byte for byte,
so it travels with the code; preferences and anything wider than one project never leave the home.
The copy is brought into step after a decision in the Library, when the Library is read, and
every ten minutes otherwise, never on a prompt's path.

- The brain wins a disagreement. Two things come in from the repository: a file the brain has
  never held, and a file that changed while the brain's copy did not (a pulled edit). Which is
  which is known from `<home>/tare/repo-memory.json`, the hash each name had when the two last
  agreed.
- A repository speaks only for itself. A file is taken in only if it is a live, project-scoped
  finding naming this repository's folder and nothing else, so cloning a repository cannot plant
  memory that applies elsewhere. What it does plant is injected into that project's conversations
  as a kept finding, with no proposal to review: the same trust a repository's `CLAUDE.md` has.
- Archiving or replacing a finding removes its copy. Deleting only the copy does nothing lasting:
  it is written again.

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
- A task an agent delegated is a conversation of its own and follows its project's dial like any
  other. An inline subagent, a workflow step and a task delegated from another environment do
  not: their turn ending is their answer to whoever started them. Their processes get `TARE_PANEL_SESSION` and `TARE_PANEL_SCOPE` blank, so
  even ones the server inherited can neither join them to the panel nor lend them a project's
  level, and they stay at `normal` (`followsAutonomyDial` in `apps/server/src/tare/TareThreads.ts`).
- The UI control (web: the thread header; mobile: the thread title menu; all three: "Set autonomy"
  in the command palette) shows the conversation's effective level, which is `level_for(session)` in Python and `sessionAutonomy` in
  `packages/tare-library/src/autonomy.ts`. Setting it moves that project's dial and joins the
  conversation's session to the panel under the project, which is what the console's `set_autonomy`
  does without a project.
- If a conversation sets its own level with `/autonomy`, that level wins until the next
  `SessionStart` clears it. The UI says so. Turning the conversation down, from the control or by
  its agent, removes an own level above the one chosen (`withOwnLevelsLowered`, as the Python's
  `autonomy.clear` does), so it follows the dial again. Without that the dial would move and the
  conversation would be carried on as far as before.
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
prompts through tare's model: a reviewer at `medium`, the ending judge at `high`. When the
developer has kept traits, both prompts also carry how they work in every project
(`everywhereBlock`), after the repository's own profile, which wins where the two differ; the
Python's prompts have no such block. The judge at `high` is told there that a trait is never by
itself a reason to stop: `high` does not pause for the developer. What differs is
how the conversation hears the answer. The hook blocks the stop; the supervisor sends the next
message into the thread as `system`, under the header
`[autonomy -- speaking for the developer while they are away]`, queued behind anything running so
it never steers a run the developer started.

- **What it leaves alone.** A run that did not complete (interrupted, failed, out of usage), a
  thread waiting on an approval or a question, one with background work or subagents still running,
  and any thread that does not follow the dial. Those stops are someone else's to answer. So is a
  run that completed before this server started: a restart reports old stops again, and one that
  completed in the moments before it is never carried on.
- **While it decides, the control says so.** `tareAutonomy.read` reports `deciding` from the moment
  the supervisor takes up a stop until it has answered. The supervisor and the client hear of a
  stop on separate streams, so the client cannot rely on asking once: it asks again shortly after a
  stop, then every few seconds while the answer is `deciding`, up to a cap
  (`tareAutonomyRefreshSignal` in `packages/client-runtime/src/state/tareLibrary.ts`). Choosing
  Normal hides it at once and nothing is sent, though the model call already made is not
  interrupted.
- **The count is in memory.** How many times in a row a thread was carried on is not written down,
  so a server restart starts it at zero and the limit of 25 counts from there. A message the
  developer types, an interrupt, or the dial at `normal` resets it.
- **The record is tare's.** Every decision is one line in `<claude home>/swarm/supervisor.jsonl`,
  in the Python's shape, under the session `t3:<thread id>`; `swarm autonomy` reads it. The control
  shows the last of them (`tareAutonomy.decisions`), which is the only place a hand-back's reason
  appears: nothing is posted into the thread when the supervisor lets it stop.
- **`high` has no production screen**, as in the Python: the judge may send a thread on to push or
  deploy. `medium` hands back any instruction that would reach production, and checks the
  instruction more strictly than the Python's gate does (`instructionProductionHit` in
  `packages/tare-supervisor/src/gate.ts`), so it hands back more often. While `high` carries a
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
immediately before writing, keeps every key it does not own (`sessions`, `plans`, `protected`,
`prompted`, `idle`, and any new ones), and writes through a temporary file and a rename. In `levels`
it only ever removes the own level of a conversation being turned down.
A concurrent Python write in the few milliseconds between the read and the rename can still be lost.
`panel_sessions` keeps its newest 200 entries, as the Python does.

Turning the dial to `normal` does not ask a running supervisor to stop, unlike the console. With
the dial-based (in-tab) `high`, no supervisor is involved.

### Mapping onto T3's runtime mode

T3's runtime mode (approvals) and interaction mode (plan/build) remain T3's settings, and tare's
level does not change them. At `high` the supervisor accepts each approval request itself
(`TareSupervisor.approve`), so the conversation never waits on the developer for one; questions and
forms are still theirs to answer. At `medium` and `normal` approvals ask as the runtime mode says.
In plan mode the control shows a hint (`tareAutonomyFit` in
`packages/client-runtime/src/state/tareLibrary.ts`): "In plan mode, carrying on only adds to the
plan."

T3's runtime mode maps to Claude permission modes as follows: `approval-required`→`default`,
`auto-accept-edits`→`acceptEdits`, `auto`→`auto`, `full-access`→`bypassPermissions`, and plan
interaction→`plan`.

## The orchestrator conversation

A project's orchestrator is the thread tagged `orchestrator` (`TARE_ORCHESTRATOR_THREAD_TAG`) that
has no parent (`isTareOrchestratorThread`): its general conversation, tied to no ticket. The tag
alone does not say, because conversations an orchestrator started used to be built with its tags;
they are no orchestrators, and get neither the role nor the brief. It plans and dispatches, and every piece of work runs in
its own conversation. Nothing of the Python is started for it. What it is told comes in two parts,
split by how often each changes:

- **The role** (`projectRole` in `packages/tare-library/src/orchestratorBrief.ts`) is fixed for the
  life of a process, so `TareThreads.forQuery` appends it to the system prompt, with
  `TARE_STATION=project` in the environment as tare's stations get. It names only Tare3's tools:
  `list_issues`, `create_issue` and `link_issue` for tickets, `t3_thread_launch`, `t3_thread_read`
  and `t3_thread_send` for the conversations that do the work, and the two below.
- **The brief** (`buildOrchestratorBrief`, sent by the `orchestratorBrief` contributor as the
  app-context entry `tare_brief`) is what stands now: open local tickets, the ready queue, memory
  proposals waiting, how the developer works in every project (`youProfile` over the traits they
  kept, the same text until one is kept or retired), and the newest standing notes. It is read again at every message and sent
  again when it changed, so a ticket filed an hour into a conversation is in the next message's
  brief. It carries no clock time: a brief that differed every turn would be resent every turn.

**Only Claude gets the role.** The system prompt is the Claude adapter's to append to. On any
provider that reads app context (the table under "Memory in a turn") an orchestrator thread gets
the brief without the role, and on the rest neither. `TARE3_PYTHON_HOOKS=1` switches the brief off
with everything else.

**Notes.** `tare_note` appends one line to `<home>/tare/orchestrator/notes.log` in the Python's
format (`TareOrchestrator.note`), tagged with the project's folder name, or `all` for every
orchestrator. The brief shows a project its own notes and those for `all`, never another project's.
A tag is the folder name with spaces and brackets turned to hyphens, and the reader compares the
name the same way. The Python's reader compares the raw name, so under the Python a project with a
space in its name never saw its own notes. The Python locks the file to append; Tare3 appends in
one write, which lands whole beside it.

**The ready queue.** `<home>/tare/orchestrator/ready.json` lists open, unassigned issues labelled
`ready-for-agent`. A scheduler source (`TareOrchestrator.refreshReadyQueue`) reads it again when it is
more than ten minutes old and some project has an unsettled orchestrator thread, through Tare3's
issue service, so it covers every tracker a project is bound to and not only GitHub. Each item has
the tracker's `key` as it is written for people; `number` is null where keys are not numbers. A
tracker that cannot be read is asked again ten minutes later, not sooner, and its project's items
stay as they were until it answers.

**Routing.** `tare_route` answers where a piece of work belongs and how it is best done
(`TareRouter`, rules in `packages/tare-router`). It starts nothing: the orchestrator acts on the
answer with `t3_thread_launch` or `t3_thread_send`. A rule decides when it can (a named target, a
leading `@name`, one distinctive project named, "start a new project"); otherwise tare's model is
asked once, and no answer or an unreadable one is `ambiguous` with the candidates, never a guess.
Each decision is a `routed` line in `<home>/swarm/routes.jsonl`, in the Python's bytes, so
`swarm routes` reads both.

What differs from the Python router:

- **The projects are Tare3's**, not every folder Claude Code was ever run in. A target given as a
  path that is in no Tare3 project is turned away, where the Python would start there.
- **New projects are proposed** under `TARE_PROJECTS_ROOT` when it is set, else under Tare3's own
  folder for named projects. Only with `TARE_PROJECTS_ROOT` set is work for no one project sent to
  that folder; otherwise it is `none`.
- **Session titles stand in for the Python's transcript reading** when the model is told what each
  project has been used for.

Two things the Python orchestrator did have no counterpart yet. An agenda item cannot be marked done
from inside a conversation: the approach lines ask the agent to say so in its closing message, and
the item stays as given. And the `ralph` approach's done-check is run by the agent itself, not by
the supervisor at each stop.

A project's name, for notes and the ready queue, is its main repository's folder name, so an
orchestrator working in a worktree reads its project's. The role in the system prompt names the
folder the process opened in.

## Needs you: tare memory counts

`tareLibrary.attention` reports proposals waiting on the developer (`tareProposalNeedsYou`: fewer
than the Python's `attention.py` counts, which includes those still gathering sightings), and
live (not archived, not superseded) memory entries due for review. Both counts come from
`listMemory`. The web sidebar entry and the mobile workspace tabs register a decisions source,
`tare-memory`, through Needs you's extension point. It adds up to two rows under "To decide", such as
"11 memory proposals wait for you" and "4 saved memories are due for review". Each row has a Review
action that opens the Library's memory "needs a look" view.

A link tare suggests between two findings is listed with the proposals but is not counted and is
not a Needs you row. It is worked out from the findings on each read, never written to
`proposals.jsonl`: the Python accepts a kind it does not know as a `supersede`. Only the decision
is stored, in `brain/link-decisions.jsonl`, so a pair decided either way is not suggested again.
A link the developer adds or removes in an entry's detail is recorded there the same way. Removing
only reaches the closing `See also` paragraph: a link written into a sentence is the author's, and
the server refuses it. Agents get no tool for either, as they get none to keep a proposal.

The counts refresh after Library decisions (`rereadMemory`). They are not polled; they go stale after
60 seconds and refresh the next time the atom is read. On mobile, the source counts the first
connected environment, which is the same one the Library opens on.

## Outside sessions

Claude Code sessions the developer started by hand in a terminal are listed at the end of Needs
you (web, desktop and both mobile apps; the section is hidden when there are none) and returned by
the `tare_outside_sessions` tool. [`TareOutsideSessions`](../../apps/server/src/tare/TareOutsideSessions.ts)
reads the record Claude Code keeps of each interactive process, `<home>/sessions/<pid>.json`, on
each ask. A record is listed only while its pid is still a `claude` process, and never when that
process was started by this server: those are Tare3's own threads, already listed as conversations.

A session is `working` while Claude Code calls it `busy` or `shell`, and `waiting` once it has been
`idle` for less than a day, unless it was never prompted or the supervisor's log
(`swarm/supervisor.jsonl`) judged that stop finished. Anything else is `idle`.

The list is read-only. The Python console answered such a session by scripting iTerm to type into
its tab and stopped one by signalling its pid; Tare3 does neither, and Claude Code has no file a
running session takes its next message from. Waiting sessions are not counted in the Needs you
badge: the list is asked for only while the page is open (every 15 seconds), so a closed page costs
no `ps`.

## Memory pages

The Library's Pages are the memory list grouped, not a second store and not written by a model: one
page per project, one per tool, one for what holds everywhere and one for preferences
(`packages/shared/src/tareMemoryPages.ts`). A line is one entry's own summary and names that entry,
so a page cannot say what no entry says, and it is current whenever the list is. Only entries in
force are on a page: active and not replaced, so a contested entry drops off until it is settled.
Clients compile pages from the list they already hold; nothing more crosses the wire. The agent
tool `tare_memory_page` compiles the same pages on the server and leaves the preferences page out,
because preferences reach an agent with the prompt they apply to.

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

Two things in a Tare3 transcript are not the developer speaking, and the pass reads past both
(`packages/tare-learner/src/transcript.ts`): a user turn that opens with the supervisor's carry-on
header, and the app-note blocks Tare3 puts ahead of what was typed.

Here the pass parts from the Python, which files a lesson for review and writes project feedback
and fix-commit findings at once. A lesson (a rule for the global `CLAUDE.md`) and a skill draft
record the sessions that showed them and are accepted by the pass at the third, through the draft
gate and the secret screen. Project feedback is counted per project in `reflect.json` and written
to that project's memory folder at the third session. Findings, those from fix commits included,
are proposals like any other. What the screens hold back shows in Needs you through one more
decisions source, `tare-learning:decisions`, a row each with an accept action and a Review action
that opens Learning; what is still short of three is listed on Learning with its count.

### The You pass

The pass that learns the developer's traits across projects (`apps/server/src/tare/YouPass.ts`,
`packages/tare-learner/src/you.ts`) is Tare3's own, so it does not stand down for the Python
timer: the Python has no such pass and reads none of its files. Only `TARE3_PYTHON_HOOKS=1`, which
hands every job to the Python, stops it. It keeps its own state
(`swarm/you.json`) and its own claim (`swarm/you.tare3.claim`), and is no part of the learn pass's
record. A trait is proposed only when words the developer typed in three sessions across at least
two projects show it, each quote checked against that project's transcripts; until then the habit
waits in the state file as leads, one per session. The proposal carries those sessions as its
sightings, so the keeper saves it. Each pass reads the newest sessions it has not read yet, a
few from each project, so successive passes work back through the last 90 days.

Two worktrees of one repository must not pass for two projects, and git can place a worktree only
while its folder stands. A removed one is placed by what the server remembers (the worktrees it
made for threads, the usage scan's saved checkouts, the folders it makes worktrees in); a session
whose folder is gone and that nothing remembers is left unread, never named after its folder.

The Python tare does not know the pass's prompt signature. While its hooks are registered it may
put memory ahead of the pass's prompt and its miner counts the call as the developer's; its learner
passes over it, as it does every one-message session.
