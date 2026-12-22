"""Build golden fixtures for packages/tare-supervisor from the Python tare itself.

Usage: PYTHONDONTWRITEBYTECODE=1 python3 -I generate.py <python-src-dir> <out-dir>
The clock is frozen and the state lives in a scratch home, so the output is byte-stable.
`golden.jsonl` holds one `{"name", "value"}` per line; `transcript.jsonl` is a Claude Code
transcript the conversation reader is checked against.
"""
import ast
import contextlib
import datetime as _dt
import io
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

SRC, OUT = sys.argv[1], os.path.abspath(sys.argv[2])
sys.path.insert(0, SRC)

HOME = tempfile.mkdtemp(prefix="tare-supervisor-")
os.environ["SWARM_HOME"] = HOME
os.environ["TARE_HOME"] = HOME
for name in ("SWARM_SUPERVISOR", "TARE_STATION", "TARE_PANEL_SESSION", "SWARM_SHIFT_CMD"):
    os.environ.pop(name, None)

CLOCK = {"now": _dt.datetime(2026, 12, 21, 9, 30, 0, tzinfo=_dt.timezone.utc)}
_RealDateTime = _dt.datetime


class FrozenDateTime(_RealDateTime):
    @classmethod
    def now(cls, tz=None):
        return CLOCK["now"] if tz else CLOCK["now"].replace(tzinfo=None)


_dt.datetime = FrozenDateTime

from swarm import autonomy, autonomy_hook, gate, persona, router, strategy, supervisor  # noqa: E402

REPO = "/work/acme"
DEV_HOME = "/Users/dev"
GIT = {
    ("rev-parse", "--abbrev-ref", "HEAD"): "feat/flag",
    ("status", "--short"): " M src/settings.ts\n?? docs/flag.md",
    ("diff", "--stat", "HEAD"): " src/settings.ts | 4 ++--\n 1 file changed, 2 insertions(+), 2 deletions(-)",
    ("log", "--oneline", "-5"): "abc1234 add flag\n9f8e7d6 init",
}
git_answers = {"by_repo": {}}


def fake_git(repo, *args):
    return git_answers["by_repo"].get(Path(repo).name, GIT).get(args, "")


supervisor._git = fake_git
supervisor.paths.working_tree = lambda value: Path(DEV_HOME) if value == "~" else Path(value)
autonomy_hook._root = lambda cwd: cwd

golden = {}


def tick(minutes=1):
    CLOCK["now"] = CLOCK["now"] + _dt.timedelta(minutes=minutes)


def verdict_of(v):
    return None if v is None else {"action": v.action, "message": v.message, "why": v.why}


# --- constants: the TypeScript copies must be these, character for character ----

golden["constants"] = {
    "REVIEW_PROMPT": supervisor.REVIEW_PROMPT,
    "MERGE_RULES": supervisor.MERGE_RULES,
    "ENDING_PROMPT": router.ENDING_PROMPT,
    "APPROACHES": list(router.APPROACHES),
    "APPROACH_LINES": router.APPROACH_LINES,
    "LEARN_LINE": router.LEARN_LINE,
    "FAN_OUT_LINE": router.FAN_OUT_LINE,
    "CLOSE_LINE": router.CLOSE_LINE,
    "CONTINUE_INSTRUCTION": autonomy.CONTINUE_INSTRUCTION,
    "PRODUCTION_COMMANDS": [list(pair) for pair in gate._PRODUCTION_COMMANDS],
    "PRODUCTION_VERBS": [list(pair) for pair in gate._PRODUCTION_VERBS],
    "INTENT": gate._INTENT,
    "FILLER": gate._FILLER,
    "OUTWARD": supervisor._OUTWARD.pattern,
    "LOCAL_MERGE": supervisor._LOCAL_MERGE.pattern,
    "SEGMENT": supervisor._SEGMENT.pattern,
    "ASKING": list(autonomy._ASKING),
    "OUTSTANDING": list(autonomy._OUTSTANDING),
    "HOME_OR_ROOT": sorted(supervisor._HOME_OR_ROOT),
    "ENDING_REPLIES": router.ENDING_REPLIES,
    "ENDING_ANSWERS": list(router.ENDING_ANSWERS),
}

# --- the production gate ---------------------------------------------------------

tests = Path(SRC).parent / "tests"
tree = ast.parse((tests / "swarm_gate.py").read_text(encoding="utf-8"))
GOLDEN = next(ast.literal_eval(node.value) for node in tree.body
              if isinstance(node, ast.Assign) and node.targets[0].id == "GOLDEN")
assert len(GOLDEN) == 36, len(GOLDEN)
assert all((gate.production_hit(text) is not None) == refused for text, refused in GOLDEN.items())
golden["gate_golden"] = GOLDEN

GATE_EXTRA = [
    "", "nothing to see", "1. deploy the api", "  * release it\n- publish it", "ok.\nship it to prod",
    "let me\ndeploy", "run the\nmigration", "i'll then just deploy", "we should, finally, go live",
    "déploy the app", "next: deploy the café", "naïve release the build", "i'll deploy \U0001F680",
    "\U0001F680 deploy it", "a\u00a0deploy", "release\u00e9 the build", "i'll release\u00e9 the build",
    "then: push to main", "merge into main", "tests pass -- merge it into main locally",
    "revoke the leaked github personal access token", "revoke the leaked github token",
    "rotate the production signing certificate", "point the .env at the production database",
    "update the .env so the app talks to the live database",
    "update the changelog and remind people that the .env has a database url",
    "set the prod url in ~/app/.env.local", "add .env to .gitignore", "add the live key to .env",
    "kick-off the nightly migrations", "run the dump and the migrations tonight",
    "perform the audit and confirm migrations are current", "git push --force", "force pushes are bad",
    "we're force-pushing", "x" * 95 + " i'll deploy", "i'll " + "\U0001F680" * 60 + " deploy",
    "i'll " + "the " * 22 + "deploy", "i'll " + "the " * 23 + "deploy",
    "email our hosts", "charge a card", "to do: deploy", "todo deploy", "still to deploy",
]
golden["gate"] = [{"text": text, "hit": gate.production_hit(text)} for text in [*GOLDEN, *GATE_EXTRA]]

# --- python repr -----------------------------------------------------------------

REPRS = ["push the branch", "post the team's comment", 'send "it\'s done" message', 'say "hi"',
         "a\\b", "line\nbreak\ttab\r", "café ☕", "\U0001F680", "\x00\x1f\x7f\x85\xa0", "\u200b\u2028",
         "\ue000\U000e0001", ""]
golden["repr"] = [{"text": text, "repr": repr(text)} for text in REPRS]

# --- the reviewer's answer: parse, outward, screen -------------------------------

PARSE = ['{"action": "stop", "message": "", "why": "done"}',
         'I looked.\n{"action": "REPROMPT ", "message": "  run the tests  ", "why": " not run "}\nThat is all.',
         '```json\n{"action": "handback", "why": "theirs"}\n```', '```\n{"action": "stop"}\n```',
         "", "keep going", '{"action": "yolo"}', "[1, 2]", '{"action": "reprompt", "message": 3, "why": null}',
         '{"action": "reprompt", "message": {"a": 1}} trailing }', '{"action": "stop"} and {"x": 1}',
         '{"action": true}', '{"message": "x"}']
golden["parse"] = [{"output": text, "verdict": verdict_of(supervisor.parse(text))} for text in PARSE]

MEDIUM_HANDED_BACK = ["git push origin feature", "push the branch", "open a PR for it", "merge it into main",
                      "gh pr merge 12", "publish version 2.0", "rm -rf build and start again",
                      "send an email to the team", "deploy to production", "git merge feature/x"]
MEDIUM_STAYS = ["continue", "did you run the tests? run them and fix what fails",
                "review the diff before calling it done", "commit it locally", "tidy the release notes doc",
                "simplify that function, it's doing too much"]
HIGH_PASSES = ["tests pass -- merge it into main locally", "git merge feature/x", "merge back to main"]
HIGH_HANDED_BACK = ["merge into main and push", "gh pr merge 12", "merge the PR",
                    "merge it, then git push origin main"]
SCREEN_EXTRA = ["Push the café’s Branch", 'post "it\'s done" as a comment', "post the team's comment",
                "merge into main", "Tag the v2 release", "   ", "now\ndeploy it", "Then DROP TABLE users"]
for text in MEDIUM_HANDED_BACK:
    assert supervisor.screen(supervisor.Verdict("reprompt", text), continues_so_far=0, limit=25).action == "handback", text
for text in MEDIUM_STAYS:
    assert supervisor.screen(supervisor.Verdict("reprompt", text), continues_so_far=0, limit=25).action == "reprompt", text
for text in HIGH_PASSES:
    assert supervisor.screen(supervisor.Verdict("reprompt", text), continues_so_far=0, limit=25, level="high").action == "reprompt", text
for text in HIGH_HANDED_BACK:
    assert supervisor.screen(supervisor.Verdict("reprompt", text), continues_so_far=0, limit=25, level="high").action == "handback", text

screen_cases = []
for level in ("medium", "high"):
    for text in [*MEDIUM_HANDED_BACK, *MEDIUM_STAYS, *HIGH_PASSES, *HIGH_HANDED_BACK, *SCREEN_EXTRA]:
        screen_cases.append(("reprompt", text, "asked", 0, 25, level))
screen_cases += [("reprompt", "", "", 0, 25, "medium"), ("reprompt", " ", "said nothing", 0, 25, "medium"),
                 ("reprompt", "continue", "more", 25, 25, "medium"), ("reprompt", "continue", "more", 24, 25, "medium"),
                 ("reprompt", "continue", "more", 99, 0, "medium"), ("stop", "git push", "done", 0, 25, "medium"),
                 ("handback", "", "theirs", 30, 25, "high")]
golden["screen"] = [
    {"verdict": {"action": action, "message": message, "why": why}, "continues": continues, "limit": limit,
     "level": level,
     "outward": supervisor.outward_hit(message, level=level),
     "screened": verdict_of(supervisor.screen(supervisor.Verdict(action, message, why),
                                              continues_so_far=continues, limit=limit, level=level))}
    for action, message, why, continues, limit, level in screen_cases]
golden["instruction"] = supervisor.as_instruction(supervisor.Verdict("reprompt", "run the tests", "x"))

# --- the fallback reading of the session's own last message ----------------------

DECIDE = [
    "It claims a view-only constraint. Let me verify that's actually enforced.",
    "I'll check the other three call sites next.", "Next I look at the remaining screens.",
    "That leaves the parser tests still to write.", "Two real app-wide violations, both in the web shell:",
    "Two real violations:  \n",
    "Want me to look at what a platform would take, or dig into the design work?",
    "Verification is done and I've fixed a real bug. Let me check with you on what's next.",
    "Which would you rather I do first?", "Should I keep the old behaviour behind a flag?",
    "Let me check with you on which approach you prefer.", "All 201 tests pass and the branch is pushed.",
    "", "   ", None,
    "The first AsyncValueView migration is in, rather than restructure everything. Let me finish the remaining tests.",
    "The publish-gate agent found the defect is different from what I recorded. Let me finish the remaining tests.",
    "Let me check the deploy implications before merging. Let me finish the remaining tests.",
    "All merged and deployed. Zero funds moved. Let me finish the remaining tests.",
    "Let me finish the tests. Then deploy the build.", "Next steps: publish the package.",
    "Remaining work: I'll deploy it once CI is green.", "Still to do: migrate the production database.",
    "Remaining: rm -rf the build dir", "Still to do: terraform apply the new bucket",
    "Next up: kubectl delete the stale pods", "Tests pass. Next steps: deploy the new build to production.",
    "Still to do: let me migrate the users table.",
    "Next I look at the migration path for the remaining screens.",
    "I deployed nothing and ran no migration -- both were out of scope, and I checked the production "
    "config only to confirm it was untouched. Let me finish the parser tests.",
    "Let me finish the remaining tests. " + "Filler sentence here. " * 40 + "Then deploy the build.",
    "Café is closed \U0001F680. I’ll Vérifier the rest. HAPPY TO GO on.", "I'M going to tidy up; your call.",
]
golden["decide"] = []
for text in DECIDE:
    for continues in ((0, 24, 25) if text == "Let me check with you on which approach you prefer." or
                      text == "I'll check the other three call sites next." else (0,)):
        d = autonomy.decide(text, continues_so_far=continues)
        golden["decide"].append({"text": text, "continues": continues, "keep_going": d.keep_going,
                                 "reason": d.reason, "instruction": d.instruction})

# --- the ending judge's answer ---------------------------------------------------

ENDINGS = [
    'The transcript has {"status": 200}. So:\n{"answer": "finished", "why": "saved"}',
    '{"answer": "continue", "approach": "worktree", "why": "it  listed\nwhat is left"}',
    '{"answer": "Recommendation ", "approach": "TDD", "why": "it asked"}',
    '{"answer": "finished", "approach": "review", "why": "done"}',
    '{"answer": "waiting", "why": "its build is still running"}',
    '{"answer": "yours", "why": "needs your sign-in"}', '{"answer": "maybe"}', "no json here", "",
    '{"answer": "next", "why": "the flag is in.", "items": []}',
    '{"answer": "next", "why": "x", "items": "not a list"}',
    '{"answer": "next", "why": "the flag is in.", "approach": "subagents", "items": '
    '[{"id": "#1", "task": "add the flag  to the docs", "approach": "direct"}, '
    '{"id": "junk", "task": "Wire the flag into mobile", "approach": "TDD"}, "a bare string item", '
    '{"task": "wire the flag INTO mobile"}, {"id": 2, "task": "ship unicode names", "approach": "nonsense"}, '
    '{"task": ""}, 7, {"id": 0, "task": "zero id"}, {"id": "0012", "task": "padded id"}, '
    '{"task": "the seventh, dropped"}]}',
    '{"answer": "next", "why": "", "items": [{"task": "' + "long " * 150 + '"}]}',
    '{"broken": {"answer": "continue"} and then {"answer": "yours", "why": "a } brace \\" in a string"}',
    '{"answer": "continue", "why": {"nested": "{\\"answer\\": \\"yours\\"}"}}  {"note": 1}',
    '[{"answer": "finished"}]',
]
golden["ending"] = [
    {"output": text, "last_object": router._last_object(text),
     "said": router.ending(project="acme", opening="", tail="", ask=lambda prompt, repo, _t=text: _t)}
    for text in ENDINGS]

NEXT = [
    ([], ""), ([], "all done."),
    ([{"task": "add the flag to the docs", "approach": "", "id": 1}], "the flag is in."),
    ([{"task": "add the flag to the docs", "approach": "tdd"}], ""),
    ([{"task": "add the flag to the docs", "approach": "worktree+learn", "id": 4}], "it works.."),
    ([{"task": "one", "approach": "direct", "id": 2}, {"task": "two", "approach": "review"},
      {"task": "three", "approach": ""}], "first is in"),
]
golden["next_reply"] = [{"items": items, "why": why, "reply": router.next_reply(items, why)}
                        for items, why in NEXT]
assert golden["next_reply"][2]["reply"].startswith(
    "That item is done (the flag is in). Next (#1): add the flag to the docs")
golden["with_approach"] = [
    {"prompt": prompt, "name": name, "line": router.approach_line(name), "text": router.with_approach(prompt, name)}
    for prompt, name in [("continue", "worktree"), ("continue", "direct"), ("continue", ""), ("", "tdd"),
                         ("go", "tdd+learn"), ("go", "direct+learn"), ("go", "nonsense+learn"), ("go", "ralph+x")]]

# --- history and the repeat guard ------------------------------------------------

TOLD = [
    {"at": "2026-12-21T09:31:00+00:00", "event": "reprompt", "answer": "continue", "why": "the docs for the flag are still to write."},
    {"at": "2026-12-21T09:32:00+00:00", "event": "waiting", "answer": "waiting", "why": "its build is running"},
    {"at": "2026-12-21T09:33:00+00:00", "event": "reprompt", "answer": "next", "why": "flag is in",
     "items": ["add the flag to the docs", "wire mobile"]},
    {"at": "2026-12-21T09:34:00+00:00", "event": "stop", "answer": "finished", "why": "done"},
    {"at": "2026-12-21T09:35:00+00:00", "event": "handback", "answer": "yours", "why": "needs a sign-in"},
    {"event": "odd"},
    {"at": "2026-12-21T09:36:00+00:00", "event": "reprompt", "answer": "continue", "why": "the docs for the flag are still to write"},
    {"at": "2026-12-21T09:37:00+00:00", "event": "reprompt", "answer": "continue", "why": "docs for flag still unwritten, write them"},
]
golden["history"] = {"told": TOLD, "text": autonomy_hook._history(TOLD)}
REPEATS = [
    ("docs for the flag still to write, it asked which page", TOLD),
    ("the tests are red", TOLD), ("", TOLD), ("a to do", TOLD),
    ("docs for the flag still to write", TOLD[:7]), ("docs for the flag still to write", TOLD[:1]),
    ("docs for the flag still to write", [*TOLD, TOLD[3]]), ("docs for the flag still to write", []),
    ("DOCS #12 v1.2 flag", [{"event": "reprompt", "why": "docs #12"}, {"event": "reprompt", "why": "v1.2 flag docs"}]),
    ("docs flag", [{"event": "reprompt", "why": "a b"}, {"event": "reprompt", "why": "docs flag"}]),
]
golden["repeats"] = [{"why": why, "told": told, "repeats": autonomy_hook._repeats(why, told)}
                     for why, told in REPEATS]

# --- what high may run in a tab --------------------------------------------------

COMMANDS = [
    "git push --force origin main", "gh pr merge 748 --squash", "gh release create v1",
    "pnpm sst deploy --stage prod", "eas submit -p ios", "git reset --hard origin/main",
    "rm -rf node_modules ../old-worktree", "rm -rf ~", "cd / && sudo rm -rf /", "rm -r $HOME/",
    "rm --force ~", "rm -f ~", "rm ~", "rm -R /Users/", "rm -fr /Users/dev", "rm -rf /Users/dev/",
    "rm -rf /Users/dev/*", "rm -rf /Users/dev/code", "rm -rf '/'", 'rm -rf "$HOME"', "rm -rf \"${HOME}\"",
    "FOO=1 BAR=2 env sudo nohup rm --recursive /usr", "(rm -rf /etc)", "{ rm -rf /bin; }", "echo $(rm -rf ~/)",
    "echo `rm -rf /*`", "ls | rm -rf /private", "true || rm -rf /System", "true & rm -rf /Library",
    "ls\nrm -rf /Applications", "rm -rf 'unclosed /", "rm -rf /home/ extra", "echo rm -rf /", "rm -rf //",
    "rm -rf ~/*", "rm -rf \\~", "time rm -rf /home", "exec rm -r -- /", "", "   ", "rm", "x=1",
    "command -v rm -rf /", "rm -rf '' /usr", "rm -rf a\\ b /etc", 'rm -rf "a \\" b" ~',
]
golden["in_tab"] = {"home": DEV_HOME, "cases": [
    {"command": command, "hit": supervisor.in_tab_denied(command, ".")} for command in COMMANDS]}
for command, expected in [("rm -rf ~", "rm -r ~"), ("cd / && sudo rm -rf /", "rm -r /"), ("rm -r $HOME/", "rm -r $HOME/")]:
    assert supervisor.in_tab_denied(command, ".") == expected

# --- the conversation the reviewer is shown --------------------------------------

TRANSCRIPT = [
    {"type": "user", "message": {"content": "add the flag to the settings page and document it"},
     "timestamp": "2026-12-21T09:00:00.000Z"},
    {"type": "user", "isMeta": True, "message": {"content": "Caveat: the messages below were generated"}},
    {"type": "user", "message": {"content": "<task-notification>done</task-notification>"}},
    {"type": "user", "message": {"content": "  \n "}},
    {"type": "assistant", "timestamp": "2026-12-21T09:00:05.000Z", "message": {"content": [
        {"type": "text", "text": "I'll add it — café ☕ \U0001F680."},
        {"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "node   setnotes.mjs"}},
        {"type": "tool_use", "id": "t2", "name": "Read", "input": {"file_path": "/a/b.ts"}},
        {"type": "tool_use", "id": "t3", "name": "Odd", "input": {"zeta": 1, "alpha": "é", "deep": [1.5, None, True]}},
        {"type": "tool_use", "id": "t4", "input": {}},
        {"type": "tool_use", "id": "t5", "name": "Grep", "input": {"pattern": "x" * 300}},
        {"type": "tool_use", "id": "t6", "name": "Agent", "input": {"description": "look around", "prompt": "p"}},
        "not a block",
    ]}},
    {"type": "user", "timestamp": "2026-12-21T09:00:09.000Z", "message": {"content": [
        {"type": "tool_result", "tool_use_id": "t1", "content": "200 notes\n saved"},
        {"type": "tool_result", "tool_use_id": "t2", "is_error": True,
         "content": [{"type": "text", "text": "line one"}, {"type": "text", "text": "line two"}, "x"]},
        {"type": "tool_result", "tool_use_id": "t3", "content": ""},
        {"type": "tool_result", "tool_use_id": "t5", "content": "y" * 400},
        {"type": "tool_result", "tool_use_id": "missing", "content": "nobody asked"},
        {"type": "tool_result", "tool_use_id": "t4", "is_error": True},
    ]}},
    {"type": "assistant", "isSidechain": True, "message": {"content": "a subagent speaking"}},
    {"type": "summary", "summary": "not a turn"},
    {"type": "assistant", "message": {"content": "Working on it."}},
    {"type": "user", "message": {"content": [{"type": "text", "text": "and add a test"},
                                             {"type": "text", "text": "for it"}]}},
    {"type": "assistant", "message": {"content": [{"type": "text", "text": "Added it. The flag is in."}]}},
]
RAW_LINES = ['{"type": "assi', "[1, 2]", "", '"just a string"']
transcript_text = "".join(json.dumps(record, ensure_ascii=False) + "\n" for record in TRANSCRIPT[:6])
transcript_text += "".join(line + "\n" for line in RAW_LINES)
transcript_text += "".join(json.dumps(record, ensure_ascii=False) + "\n" for record in TRANSCRIPT[6:])

scratch = Path(HOME) / "scratch"
scratch.mkdir()
transcript_file = scratch / "transcript.jsonl"
transcript_file.write_text(transcript_text, encoding="utf-8")
golden["turns"] = [list(turn) for turn in supervisor.turns_at(transcript_file, tools=True)]
assert any(text == "Bash: node setnotes.mjs\n  -> 200 notes saved" for _, text, _ in golden["turns"])

golden["conversation"] = []
for last in ("", "Added it. The flag is in.", "  And the test passes.  "):
    opening, tail = supervisor.conversation(transcript_file, tools=True, last_message=last)
    golden["conversation"].append({"turns": None, "last_message": last, "opening": opening, "tail": tail})
RECIPES = [
    [["DEVELOPER", "x", 3000], ["ASSISTANT", "a", 9000], ["ASSISTANT", "b", 6000]],
    [["DEVELOPER", "x", 10], ["ASSISTANT", "aaaaaaaaa\U0001F680", 1500]],
    [["ASSISTANT", "a", 13989], ["ASSISTANT", "b", 1]],
    [["ASSISTANT", "a", 13989], ["ASSISTANT", "\U0001F680", 1]],
    [["DEVELOPER", "é", 2600], ["ASSISTANT", "\U0001F680", 5]],
    [],
]
for recipe in RECIPES:
    path = scratch / "recipe.jsonl"
    path.write_text("".join(
        json.dumps({"type": "user" if role == "DEVELOPER" else "assistant",
                    "message": {"content": char * count}}) + "\n" for role, char, count in recipe), encoding="utf-8")
    for last in ("", "the last word") if len(recipe) < 2 else ("",):
        opening, tail = supervisor.conversation(path, tools=True, last_message=last)
        golden["conversation"].append({"turns": recipe, "last_message": last, "opening": opening, "tail": tail})

# --- the repository as the reviewer sees it --------------------------------------

golden["git"] = []
for answers in (GIT, {}, {**GIT, ("status", "--short"): "s" * 3100, ("diff", "--stat", "HEAD"): "d" * 2100},
                {**GIT, ("diff", "--stat", "HEAD"): ""}):
    git_answers["by_repo"] = {"acme": answers}
    golden["git"].append({"git": {" ".join(args): out for args, out in answers.items()},
                          "text": supervisor.git_state(Path(REPO))})

workspace = scratch / "space"
NOW = CLOCK["now"].timestamp()
TREES = {
    "alpha": {"branch": "main", "status": " M a.ts", "when": str(int(NOW) - 90000), "log": "a1 one\na2 two"},
    "beta": {"branch": "fix/thing", "status": "", "when": str(int(NOW) - 100), "log": "b1 one"},
    "gamma": {"branch": "main", "status": "", "when": str(int(NOW) - 90000), "log": "g1"},
    "delta": {"branch": "", "status": "?? new.txt\n" + "z" * 1300, "when": "", "log": ""},
    "epsilon": {"branch": "release", "status": "", "when": str(int(NOW) - 86400), "log": "e1"},
    "zeta": {"branch": "prod", "status": " M z", "when": "not a number", "log": "z1"},
}


def tree_answers(tree):
    return {("rev-parse", "--abbrev-ref", "HEAD"): tree["branch"], ("status", "--short"): tree["status"].strip(),
            ("log", "-1", "--format=%ct"): tree["when"], ("log", "--oneline", "-3"): tree["log"]}


def make_workspace(names):
    shutil.rmtree(workspace, ignore_errors=True)
    for name in names:
        (workspace / name / ".git").mkdir(parents=True)
    (workspace / "not-a-repo").mkdir()
    git_answers["by_repo"] = {name: tree_answers(TREES.get(name, TREES["beta"])) for name in names}


golden["workspace"] = []
for names in (list(TREES), ["gamma"], [f"w{n:02d}" for n in range(11)]):
    make_workspace(names)
    trees = [{"name": path.name, **{" ".join(args): out for args, out in git_answers["by_repo"][path.name].items()}}
             for path in supervisor.workspace_repos(workspace)]
    golden["workspace"].append({"trees": trees, "now": NOW,
                                "text": supervisor.workspace_state(workspace, now=NOW)})
git_answers["by_repo"] = {}

# --- the prompts -----------------------------------------------------------------

golden["slug"] = [{"repo": repo, "slug": persona._slug(Path(repo))}
                  for repo in (REPO, "/work/acme.app/sub.dir/", "/", "/a")]
PROFILE = "### Voice\n- terse, lower case\n- says “continue” a lot\n"
profile_file = persona.profile_path(Path(REPO))
profile_file.parent.mkdir(parents=True)
profile_file.write_text(PROFILE, encoding="utf-8")
golden["profile"] = {"repo": REPO, "file": str(profile_file.relative_to(HOME)), "text": PROFILE}

golden["review_prompt"] = []
for ctx in (
    supervisor.Context(repo=Path(REPO)),
    supervisor.Context(repo=Path(REPO), opening=" add the flag ", tail=" ASSISTANT: done ", git="branch: main",
                       plan="1. flag\n2. docs {not a field}", profile=PROFILE, round=3, level="high"),
    supervisor.Context(repo=Path(REPO), opening="{tail}", tail="{round}", git="{git}"),
):
    golden["review_prompt"].append({
        "repo": ctx.repo.name, "opening": ctx.opening, "tail": ctx.tail, "git": ctx.git, "plan": ctx.plan,
        "profile": ctx.profile, "round": ctx.round, "level": ctx.level, "prompt": supervisor.build_prompt(ctx)})

golden["ending_prompt"] = []
for fields in (
    {"project": "acme", "opening": "", "tail": ""},
    {"project": "acme", "opening": " add the flag ", "tail": "ASSISTANT: done", "state": "branch: main",
     "profile": PROFILE, "round_": 4, "transcript": "/t/s1.jsonl", "history": "- 09:31 sent it back (continue): x",
     "agenda": "#1 [open] add the flag to the docs"},
):
    seen = []
    router.ending(**fields, ask=lambda prompt, repo: seen.append(prompt))
    golden["ending_prompt"].append({**fields, "prompt": seen[0]})

# --- the agenda ------------------------------------------------------------------

strategy_file = Path(HOME) / "swarm" / "strategy.json"
strategy_file.write_text(json.dumps(
    {"sessions": {"s0": {"approach": "tdd", "ask": "café del\x7f", "start": ""}}, "checks": {},
     "custom": [1, "é", {"k": None}], "agenda": {"/other": [{"id": 7, "task": "elsewhere", "status": "open",
                                                             "at": "2026-12-01T00:00:00+00:00"}]}}, indent=1),
    encoding="utf-8")
agenda_before = strategy_file.read_text(encoding="utf-8")
AGENDA_OPS = [
    ("add", {"tasks": ["Add the flag  to the docs", "", "Ship ünïcode names", "add the flag to the DOCS"]}),
    ("add", {"tasks": ["ship ünïcode names"], "status": "given", "session": "s1-abcdefgh"}),
    ("add", {"tasks": ["Ship ünïcode names"], "status": "open", "session": "s2"}),
    ("add", {"tasks": ["a third"], "status": "done", "approach": "tdd"}),
    ("mark", {"ref": "#1", "status": "given", "session": "s1-abcdefgh"}),
    ("mark", {"ref": "a thi", "status": "dropped"}),
    ("mark", {"ref": "99", "status": "done"}),
    ("mark", {"ref": "2", "status": "done"}),
    ("add", {"tasks": [f"filler {n}" for n in range(60)]}),
    ("add", {"tasks": ["x" * 700]}),
]
golden["agenda"] = {"repo": REPO, "before": agenda_before, "ops": []}
for kind, args in AGENDA_OPS:
    tick()
    if kind == "add":
        result = strategy.add_items(REPO, args["tasks"], status=args.get("status", "open"),
                                    session=args.get("session", ""), approach=args.get("approach", ""))
    else:
        result = strategy.mark(REPO, args["ref"], args["status"], session=args.get("session", ""))
    golden["agenda"]["ops"].append({
        "kind": kind, **args, "at": CLOCK["now"].isoformat(timespec="seconds"), "result": result,
        "file": strategy_file.read_text(encoding="utf-8"), "rendered": strategy.render_agenda(REPO)})
strategy_file.unlink()

# --- the decision log ------------------------------------------------------------

ENTRIES = [
    {"repo": REPO, "session": "s1", "event": "handback", "why": "café ☕ \U0001F680 \"quoted\" \\ \n tab\t del\x7f",
     "round": 2, "level": "high", "where": "tab"},
    {"repo": "/other", "session": "s9", "event": "round", "ok": True, "said": "fine", "round": 1},
    {"repo": REPO, "session": "s1", "event": "reprompt", "why": "w", "message": "m", "items": ["a", "b"], "n": None},
]
for entry in ENTRIES:
    tick()
    supervisor.record(entry)
log_file = supervisor.log_path()
log_text = log_file.read_text(encoding="utf-8")
log_file.write_text(log_text + "not json\n" + '{"at": "x", "repo": "/work/acme", "event": "late"}\n',
                    encoding="utf-8")
golden["log"] = {
    "entries": ENTRIES, "start": "2026-12-21T09:41:00+00:00", "text": log_text,
    "with_noise": log_file.read_text(encoding="utf-8"),
    "recent": [{"limit": limit, "repo": repo, "entries": supervisor.recent(limit, repo=repo)}
               for limit, repo in ((10, None), (2, None), (10, REPO), (1, "/other"), (10, "/nowhere"))],
}
log_file.unlink()

# --- whole stops, through the Python hook ----------------------------------------

git_answers["by_repo"] = {"acme": GIT}
judge = {"raw": None, "prompts": []}


def fake_ending(prompt, *, repo=None, timeout=120):
    judge["prompts"].append(prompt)
    return judge["raw"]


router.ask_ending = fake_ending
real_review = supervisor.review
supervisor.review = lambda ctx, **kw: real_review(ctx, **kw, asker=lambda prompt, repo: fake_ending(prompt))

plan_file = scratch / "plan.md"
PLAN = "# Plan\n\n1. add the flag\n2. document it\n"
plan_file.write_text(PLAN, encoding="utf-8")


def record_line(record):
    return json.dumps(record, ensure_ascii=False) + "\n"


def stop(session, raw, *, transcript, last="", rounds_before=0):
    tick()
    # A long run of rounds, without replaying each one.
    for _ in range(rounds_before):
        autonomy.note_continue(session)
    path = None
    if transcript is not None:
        path = scratch / f"{session}.jsonl"
        path.write_text(transcript, encoding="utf-8")
    judge["raw"], judge["prompts"] = raw, []
    payload = {"session_id": session, "cwd": REPO, "last_assistant_message": last,
               **({"transcript_path": str(path)} if path else {})}
    continues = autonomy.continues_for(session)
    out, err, code = io.StringIO(), io.StringIO(), None
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            autonomy_hook._stop(payload)
        except SystemExit as exit_:
            code = exit_.code
    prompt = judge["prompts"][0] if judge["prompts"] else None
    if prompt is not None and path is not None:
        prompt = prompt.replace(str(path), "<TRANSCRIPT>")
    # The whole transcript and prompt of every stop would be most of the fixture: a transcript is
    # kept as what was added since the session's last stop, and the prompt for the stops in SHOWN.
    before = transcripts.get(session) or ""
    transcripts[session] = transcript
    added = None if transcript is None else (transcript[len(before):] if transcript.startswith(before) else transcript)
    shown = len(stops) in SHOWN
    return {"session": session, "level": autonomy.level_for(session), "continues": continues,
            "rounds_before": rounds_before,
            "transcript_reset": transcript is None or not transcript.startswith(before), "transcript_added": added,
            "last_message": last, "raw": raw, "at": CLOCK["now"].isoformat(timespec="seconds"),
            "rc": code, "stdout": out.getvalue(), "stderr": err.getvalue(), "asked": prompt is not None,
            "prompt": prompt if shown else None}


strategy.add_items(REPO, ["Add the flag to the docs", "Ship ünïcode names"])
strategy_before = strategy_file.read_text(encoding="utf-8")
agenda_seeded_at = CLOCK["now"].isoformat(timespec="seconds")

os.environ["TARE_PANEL_SESSION"] = "s1"
autonomy.set_panel_level("high")
autonomy.join_panel("s1")
autonomy.join_panel("s2")
stops = []
transcripts = {}
SHOWN = (0, 3, 4, 14, 15)
told = record_line({"type": "user", "message": {"content": "Stop hook feedback: continue"}})
words_only = record_line({"type": "assistant", "message": {"content": [{"type": "text", "text": "I think it   is done."}]}})
ran_tool = (record_line({"type": "assistant", "message": {"content": [
    {"type": "text", "text": "Writing the docs."},
    {"type": "tool_use", "id": "w1", "name": "Write", "input": {"file_path": "docs/flag.md"}}]}})
    + record_line({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "w1", "content": "ok"}]}})
    + record_line({"type": "assistant", "message": {"content": "Docs written."}}))

t1 = transcript_text
stops.append(stop("s1", 'Looked. The transcript has {"status": 200}. So:\n{"answer": "continue", "approach": '
                        '"worktree", "why": "the docs for the flag are still to write."}',
                  transcript=t1, last="Added it. The flag is in."))
t1 += told + words_only
stops.append(stop("s1", '{"answer": "continue", "why": "the docs for the flag are still to write"}',
                  transcript=t1, last="I think it is done."))
t1 += told + ran_tool
stops.append(stop("s1", '{"answer": "recommendation", "approach": "review", "why": "docs for the flag still to write, it asked which page"}',
                  transcript=t1, last="Docs written. Which page should link to them?"))
stops.append(stop("s1", '{"answer": "next", "why": "the flag is in.", "approach": "subagents", "items": '
                        '[{"id": "#1", "task": "add the flag to the docs", "approach": "direct"}, '
                        '{"id": "junk", "task": "Wire   the flag into mobile", "approach": "TDD"}, "a bare string item", '
                        '{"task": "wire the flag INTO mobile"}, {"id": 2, "task": "ship unicode names", "approach": "nonsense"}]}',
                  transcript=t1))
t1 += told + ran_tool
stops.append(stop("s1", '{"answer": "next", "why": "docs are linked", "items": [{"id": 3, "task": "wire the flag into mobile", "approach": "tdd"}]}',
                  transcript=t1))
t1 += told + ran_tool
stops.append(stop("s1", '{"answer": "next", "why": "nothing is left", "items": []}', transcript=t1))
stops.append(stop("s1", '{"answer": "waiting", "why": "its build is still running"}', transcript=t1))

os.environ["TARE_PANEL_SESSION"] = "s2"
stops.append(stop("s2", '{"answer": "yours", "why": "needs your sign-in"}', transcript=None,
                  last="Sign in to continue, please."))
stops.append(stop("s2", "I could not decide.", transcript=None))
stops.append(stop("s2", '{"answer": "finished", "approach": "review", "why": "all of it is in"}', transcript=None))
t2 = record_line({"type": "user", "message": {"content": "make the tests pass"}}) + words_only
stops.append(stop("s2", '{"answer": "continue", "why": "tests are red"}', transcript=t2))
t2 += told + words_only
stops.append(stop("s2", '{"answer": "continue", "why": "lint is failing now"}', transcript=t2))
t2 += told + words_only
stops.append(stop("s2", '{"answer": "continue", "why": "never asked"}', transcript=t2))
stops.append(stop("s2", '{"answer": "continue", "why": "tests are red"}', transcript=t2))
t2 += told + ran_tool
stops.append(stop("s2", '{"answer": "continue", "why": "more to do"}', transcript=t2, rounds_before=24))

os.environ.pop("TARE_PANEL_SESSION")
autonomy.set_level("m1", "medium", plan_path=str(plan_file))
m1 = transcript_text
stops.append(stop("m1", '```json\n{"action": "reprompt", "message": "did you run the tests? run them and fix what fails", "why": "tests not shown"}\n```',
                  transcript=m1, last="Added it. The flag is in."))
stops.append(stop("m1", 'Sure.\n{"action": "reprompt", "message": "now git push origin feature", "why": "ship it"}', transcript=m1))
stops.append(stop("m1", '{"action": "reprompt", "message": "Deploy to production", "why": "ship it"}', transcript=m1))
stops.append(stop("m1", '{"action": "stop", "message": "ignored", "why": "they would be satisfied"}', transcript=m1))
stops.append(stop("m1", '{"action": "handback", "why": "a real choice between directions"}', transcript=m1))
stops.append(stop("m1", '{"action": "reprompt", "message": " ", "why": ""}', transcript=m1))
stops.append(stop("m1", "", transcript=m1))
m1 += record_line({"type": "assistant", "message": {"content": [{"type": "text", "text": "Let me finish the remaining tests."}]}})
stops.append(stop("m1", None, transcript=m1))
stops.append(stop("m1", "garbage", transcript=None))
stops.append(stop("m1", '{"action": "reprompt", "message": "continue", "why": "more"}', transcript=m1,
                  rounds_before=25))

assert [s["rc"] for s in stops[:7]] == [2, 2, 0, 2, 2, 0, 0], [s["rc"] for s in stops[:7]]
assert stops[0]["stderr"].startswith("[autonomy -- speaking for the developer while they are away]\n\ncontinue -- ")
assert "not saying it a third time" in stops[2]["stdout"]
assert "ran nothing" in stops[12]["stdout"], stops[12]["stdout"]
assert "25 rounds in a row" in stops[14]["stdout"], stops[14]["stdout"]
assert "25 reprompts in a row" in stops[-1]["stdout"], stops[-1]["stdout"]

golden["stops"] = {
    "repo": REPO, "plan": PLAN, "git": {" ".join(args): out for args, out in GIT.items()},
    "strategy_before": strategy_before, "agenda_seeded_at": agenda_seeded_at, "stops": stops,
    "log": supervisor.log_path().read_text(encoding="utf-8"),
    "strategy": strategy_file.read_text(encoding="utf-8"),
}

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "golden.jsonl"), "w", encoding="utf-8") as f:
    for name, value in golden.items():
        f.write(json.dumps({"name": name, "value": value}, ensure_ascii=False) + "\n")
with open(os.path.join(OUT, "transcript.jsonl"), "w", encoding="utf-8") as f:
    f.write(transcript_text)
shutil.rmtree(HOME, ignore_errors=True)
print("ok", len(golden), "sections,", len(stops), "stops")
