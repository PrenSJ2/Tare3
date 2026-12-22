"""Build golden fixtures for packages/tare-learner from the Python tare itself.

Usage: PYTHONDONTWRITEBYTECODE=1 python3 -I generate.py <python-src-dir> <out-dir>
`<out-dir>` is replaced whole: point it at `golden` beside this file, never at this folder.
Every clock and id the Python reads is frozen so the output is byte-stable. The Python only ever
runs against scratch homes under a temp directory.
"""
import datetime as _dt
import json
import os
import shutil
import subprocess
import sys
import tempfile
import types

SRC, OUT = sys.argv[1], os.path.abspath(sys.argv[2])
sys.path.insert(0, SRC)

NOW = _dt.datetime(2026, 12, 21, 9, 30, 0, tzinfo=_dt.timezone.utc)
EPOCH = NOW.timestamp()
SCRATCH = os.path.realpath(tempfile.mkdtemp(prefix="tare-learner-fixtures-"))
os.chdir(SCRATCH)


class FrozenDateTime(_dt.datetime):
    @classmethod
    def now(cls, tz=None):
        return NOW if tz else NOW.replace(tzinfo=None)


counter = {"n": 0}


def next_id():
    counter["n"] += 1
    return types.SimpleNamespace(hex=f"{counter['n']:02d}" + "a" * 30)


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def jsonl(lines):
    return "".join(json.dumps(line, ensure_ascii=False) + "\n" for line in lines)


def said(text):
    return {"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}}


def typed(text, **extra):
    return {"type": "user", "message": {"content": text}, **extra}


def copy_tree(source, target, keep=lambda relative: True):
    for folder, _, names in os.walk(source):
        for name in names:
            full = os.path.join(folder, name)
            relative = os.path.relpath(full, source)
            if keep(relative):
                os.makedirs(os.path.dirname(os.path.join(target, relative)), exist_ok=True)
                shutil.copyfile(full, os.path.join(target, relative))


shutil.rmtree(OUT, ignore_errors=True)

# --- one pass over conversations ---------------------------------------------------------------

home = os.path.join(SCRATCH, "home")
os.environ["TARE_HOME"] = home
os.environ["SWARM_HOME"] = home

from tare import brain, harvest, learner, outcomes, proposals, reflect  # noqa: E402
from swarm import persona  # noqa: E402

learner.datetime = FrozenDateTime
outcomes.datetime = FrozenDateTime
persona.datetime = FrozenDateTime
proposals.time = types.SimpleNamespace(time=lambda: EPOCH, strftime=lambda fmt: NOW.strftime(fmt))
proposals.uuid = types.SimpleNamespace(uuid4=next_id)

S1 = "11111111-aaaa-4aaa-8aaa-000000000001"
S2 = "22222222-bbbb-4bbb-8bbb-000000000002"
NOISE = "33333333-cccc-4ccc-8ccc-000000000003"
OWN = "44444444-dddd-4ddd-8ddd-000000000004"
LIVE = "55555555-eeee-4eee-8eee-000000000005"
# Seconds before NOW each transcript was last written: the newest quiet one is read first.
AGES = {S1: 3600, S2: 7200, NOISE: 10800, OWN: 14400, LIVE: 600}
shop = os.path.join(home, "projects", "-Users-x-shop")

write(os.path.join(shop, f"{S1}.jsonl"), jsonl([
    typed("deploy the site", cwd="/Users/x/shop"),
    said("I deployed via the console."),
    {"type": "assistant", "isSidechain": True,
     "message": {"content": [{"type": "text", "text": "a subagent's aside"}]}},
    typed("no — always deploy with SST, never the console 🚀"),
    typed("<system-reminder>not the developer</system-reminder>"),
    typed("a meta line", isMeta=True),
    {"type": "user", "message": {"content": [{"type": "tool_result", "content": "ok"}]}},
    said("Redeployed with SST."),
    typed("and everywhere, not just here: never push to main without asking"),
    said("Understood — noted both rules for the café site."),
]))
write(os.path.join(shop, f"{S2}.jsonl"), jsonl([
    typed("ship the iOS build", cwd="/Users/x/shop"),
    said("Bumped the version and built the archive."),
    typed("no: deploy websites straight to production, the staging stage is gone"),
    said("Deployed to production."),
    "not an object",
]) + "{torn json\n")
write(os.path.join(shop, f"{NOISE}.jsonl"), jsonl([typed("hi", cwd="/Users/x/shop")]))
write(os.path.join(shop, f"{OWN}.jsonl"), jsonl([
    typed(harvest.HARVEST_PROMPT_SIGNATURE + "\n\nBelow is a fix commit", cwd="/Users/x/shop"),
    said("NONE"),
    typed("again"),
]))
write(os.path.join(shop, f"{LIVE}.jsonl"), jsonl([
    typed("still going", cwd="/Users/x/shop"), said("ok"), typed("carry on"),
]))
write(os.path.join(shop, S1, "subagents", "agent-1.jsonl"), jsonl([
    typed("subagent prompt", cwd="/Users/x/shop"), said("ok"), typed("more"),
]))
for stem, age in AGES.items():
    os.utime(os.path.join(shop, f"{stem}.jsonl"), (EPOCH - age, EPOCH - age))

write(os.path.join(shop, "memory", "MEMORY.md"),
      "# Index\n- [Kept](kept.md) — still here\n- [Gone](gone.md) — deleted\n")
write(os.path.join(shop, "memory", "kept.md"), "---\nname: kept\ndescription: still here\n---\nx")
write(os.path.join(shop, "memory", "unlisted.md"),
      "---\nname: unlisted\ndescription: was never indexed\n---\nx")
write(os.path.join(home, "CLAUDE.md"), "# Mine\n\nKeep replies short.\n")
write(os.path.join(home, "skills", "ship-android", "SKILL.md"),
      "---\nname: ship-android\n"
      "description: \"Publish the Android bundle to the Play Console after a version bump\"\n---\n")
for name, body, when in [
    ("deploy-with-sst", "Deploy websites with SST to the staging stage first.", "deploy"),
    ("use-uv", "Run Python tooling through uv, never pip directly.", "python"),
]:
    write(os.path.join(home, "brain", "preferences", f"{name}.md"),
          f"---\nname: {name}\nscope: universal\napplies_when: [{when}]\n---\n\n{body}\n")
write(os.path.join(home, "tare", "injections.jsonl"), jsonl([
    {"at": "2026-12-21T07:30:00+00:00", "session_id": S2, "project": "shop", "prompt": "ship",
     "names": ["deploy-with-sst", "use-uv", "no-longer-saved"]},
    {"at": "2026-12-21T07:31:00+00:00", "session_id": "someone-else", "project": "p",
     "prompt": "x", "names": ["use-uv"]},
    {"at": "2026-12-21T07:32:00+00:00", "session_id": S2, "project": "shop", "prompt": "again",
     "names": ["use-uv"]},
]) + "torn\n")

copy_tree(home, os.path.join(OUT, "pass", "before"))

RELEASE = ["bump the version", "build the archive", "upload to TestFlight", "submit for review"]
IMPORT = ["export the dump from production", "load the dump into staging", "run the migration checks"]
REPLIES = {
    S1: json.dumps({
        "feedback": [
            {"name": "Deploy with SST", "description": "deploys go through   SST",
             "rule": "Deploy with SST,\nnever the AWS console.", "why": "the console drifts",
             "how": "any deploy in shop", "scope": "project", "kind": "correction",
             "quote": "no — always deploy with SST, never the console 🚀"},
            {"name": "ask-before-main", "rule": "Never push to main without asking.",
             "why": "shared repos", "scope": "Everywhere"},
            {"name": "ask-before-force", "rule": "Ask before force-pushing.", "scope": "everywhere"},
            {"name": "ask-again", "rule": "never push to main, without asking", "scope": "everywhere"},
        ],
        "findings": [
            {"name": "sst-needs-node-20", "claim": "SST v3 fails silently on Node 18.",
             "why": "the deploy exits 0", "apply": "check node -v first", "scope": "Tool",
             "tools": ["sst", " "], "tags": ["node"]},
        ],
        "procedures": [
            {"name": "ios-release", "description": "Ship an iOS release to TestFlight and the café App Store listing",
             "steps": RELEASE},
            {"name": "db-import", "description": "Import the production database into staging for a rehearsal",
             "steps": IMPORT},
            {"name": "rel", "description": "release", "steps": RELEASE[:3]},
            {"name": "ship-app", "description": "Publish the Android bundle to the Play Console after a version bump",
             "steps": RELEASE},
            {"name": "too-thin", "description": "Two steps are not a procedure", "steps": ["one", "two"]},
        ],
    }, ensure_ascii=False),
    S2: "Here is what I found:\n" + json.dumps({
        "feedback": [
            {"name": "deploy-to-prod", "description": "",
             "rule": "No: deploy websites straight to production, staging stage is gone; SST deploy targets prod now",
             "scope": "project"},
            {"name": "deploy-with-sst", "rule": "Keep deploying with SST.", "kind": "confirmation"},
        ],
        "findings": [
            {"name": "sst-node-18", "claim": "SST v3 fails on Node 18 silently.", "scope": "tool"},
            "not a finding",
        ],
        "procedures": [
            {"name": "release-the-app", "matches": "ios-release", "steps": RELEASE},
            {"name": "db-import", "steps": IMPORT + ["compare the row counts"]},
            {"name": "rel", "description": "release", "steps": RELEASE[:3]},
            {"name": "ship-app", "steps": RELEASE},
        ],
    }, ensure_ascii=False) + "\nThat is all.",
}

prompts, requests = {}, []
real_propose = proposals.propose


def recording_propose(kind, text, **fields):
    requests.append({"kind": kind, "text": text, **fields})
    return real_propose(kind, text, **fields)


proposals.propose = recording_propose


def asker(prompt):
    stem = next(s for s in REPLIES if s not in prompts)
    prompts[stem] = prompt
    return REPLIES[stem]


got = {}


def reflect_fn(*, since):
    got["reflection"] = reflect.reflect(since=since, now=EPOCH, asker=asker)
    return got["reflection"]


learner.run_once = lambda conn, _run_once=learner.run_once: _run_once(
    conn, now=NOW, projects=[], reflect_fn=reflect_fn,
    build_fn=lambda conn: {"transcripts": 3, "invocations": 9, "tagged": 1, "tag_failed": 0})
record = learner.run(None)
assert record is not None and record.ok, record
assert list(prompts) == [S1, S2], prompts

OWNED = ("CLAUDE.md", "swarm/reflect.json", "swarm/learn-last-run.json", "swarm/learn.log",
         "tare/outcomes.json", "tare/skill-drafts/", "skills/", "projects/-Users-x-shop/memory/")
owned = lambda relative: relative.startswith(OWNED)
copy_tree(home, os.path.join(OUT, "pass", "after-pass"), owned)

assert reflect.settle_lesson(1, accept=True) is not None
assert reflect.settle_lesson(2, accept=False) is not None
assert reflect.settle_lesson(2, accept=True) is None
assert reflect.reject_draft("db-import")
reflect.accept_draft("ios-release")
copy_tree(home, os.path.join(OUT, "pass", "after-review"), owned)

for stem, prompt in prompts.items():
    write(os.path.join(OUT, "pass", "prompts", f"{stem}.txt"), prompt)
write(os.path.join(OUT, "pass", "expected.json"), json.dumps({
    "replies": REPLIES,
    "ages": AGES,
    "proposals": requests,
    "summary": record.summary(),
}, indent=1, ensure_ascii=False) + "\n")

# --- harvest: a fix commit as a finding ---------------------------------------------------------

CAUSAL = ("The startup sequence set the default tab before the overview returned, "
          "because the fetch resolves after mount, which meant that every reload "
          "flickered through the wrong tab before settling on the right one. " * 2).strip()
COMMITS = [
    ["fix(ui): kill the reload flicker that every reload showed before the overview fetch returned", CAUSAL],
    ["feat(ui): add a new tab", CAUSAL],
    ["fix(ui): typo", "small"],
    ["fix(api): rename a field", ("Renamed for consistency across the codebase. " * 12).strip()],
    ["fixture: not a fix", CAUSAL],
]
repo = os.path.join(SCRATCH, "proj")
os.makedirs(repo)
git = lambda *args: subprocess.run(
    ["git", "-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false",
     *args], capture_output=True, check=True, text=True).stdout.strip()
git("init", "-q")
for index, (subject, body) in enumerate(COMMITS):
    write(os.path.join(repo, f"f{index}.txt"), str(index))
    git("add", "-A")
    git("commit", "-q", "-m", subject, "-m", body)

REPLY = ("NAME: A default set before a fetch resolves flickers!\n"
         "SCOPE: Universal\nTOOLS:\nTAGS: ui, startup ,\n"
         "CLAIM: A default set before an async fetch\n  resolves flickers on every reload.\n"
         "WHY: The fetch resolves after mount, so the first paint uses the default.\n"
         "APPLY: Wait for the overview before choosing a tab.\n")
asked = []
harvest._ask = lambda prompt, **kw: asked.append(prompt) or REPLY
brain.recall = lambda conn, query, limit=5: [
    types.SimpleNamespace(name="flicker", summary="A default set before a fetch flickers. " * 8)]
brain.reindex = lambda conn: None
write(os.path.join(home, "brain", "findings", "by-hand.md"),
      "---\nname: by-hand\nscope: universal\nsuperseded_by: null\n---\n\nHand written.\n")
results = harvest.harvest(None, __import__("pathlib").Path(repo), since="2020-01-01",
                          limit=5, apply=True)
assert [r.skipped for r in results] == [""], results
sha = results[0].candidate.sha
again = harvest.harvest(None, __import__("pathlib").Path(repo), since="2020-01-01",
                        limit=5, apply=True)
assert again[0].skipped == f"{sha} already produced a finding", again

name = results[0].name
write(os.path.join(OUT, "harvest", "finding.md"),
      read(os.path.join(home, "brain", "findings", f"{name}.md")).replace(sha, "@SHA@"))
write(os.path.join(OUT, "harvest", "prompt.txt"), asked[0].replace(sha, "@SHA@"))
write(os.path.join(OUT, "harvest", "expected.json"), json.dumps({
    "commits": COMMITS, "reply": REPLY, "name": name,
    "recalled": {"name": "flicker", "summary": "A default set before a fetch flickers. " * 8},
}, indent=1) + "\n")

# --- persona: the profile the supervisor acts from ----------------------------------------------

site = os.path.join(SCRATCH, "work", "site.app")
os.makedirs(site)
write(os.path.join(site, "AGENTS.md"), "Use pnpm. Never npm.\n")
sessions = {
    "aaaa0001": (300, site, [
        typed("add a dark mode toggle"), said("Added the toggle and a test. " * 40),
        typed("looks great, commit it"), said("Committed."),
    ]),
    "aaaa0002": (900, site + "/packages/ui", [
        typed("why is it tied to the header? it shouldn't be"),
        typed("<command-name>/clear</command-name>"),
    ]),
    "aaaa0003": (100, "/somewhere/else", [typed("not this repository"), said("ok"), typed("no")]),
}
for stem, (age, cwd, lines) in sessions.items():
    lines[0]["cwd"] = cwd
    path = os.path.join(home, "projects", "-work-site", f"{stem}.jsonl")
    write(path, jsonl(lines))
    write(os.path.join(OUT, "persona", "projects", "-work-site", f"{stem}.jsonl"),
          read(path).replace(site, "@REPO@"))
    os.utime(path, (EPOCH - age, EPOCH - age))
write(os.path.join(OUT, "persona", "AGENTS.md"), read(os.path.join(site, "AGENTS.md")))

SUMMARY = "### Voice\n- Short. \"looks great, commit it\".\n"
persona.shutil = types.SimpleNamespace(which=lambda name: "/usr/bin/claude")
persona.supervised_env = lambda: {}
persona.subprocess = types.SimpleNamespace(
    SubprocessError=subprocess.SubprocessError,
    run=lambda args, **kw: asked.append(args[2]) or types.SimpleNamespace(
        returncode=0, stdout=SUMMARY + "\n"))
write(os.path.join(OUT, "persona", "profile.md"),
      read(str(persona.build(__import__("pathlib").Path(site)))))
write(os.path.join(OUT, "persona", "prompt.txt"), asked[-1])
persona.subprocess.run = lambda args, **kw: types.SimpleNamespace(returncode=1, stdout="")
write(os.path.join(OUT, "persona", "profile-no-summary.md"),
      read(str(persona.build(__import__("pathlib").Path(site)))))
write(os.path.join(OUT, "persona", "expected.json"), json.dumps({
    "summary": SUMMARY,
    "ages": {stem: age for stem, (age, _, _) in sessions.items()},
}, indent=1) + "\n")

shutil.rmtree(SCRATCH)
print(f"wrote {OUT}")
