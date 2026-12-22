"""Build golden fixtures for packages/tare-router from the Python tare itself.

Usage: PYTHONDONTWRITEBYTECODE=1 python3 -I generate.py <python-src-dir> <out-dir>

The clock and the route ids are frozen, the known projects are given rather than discovered
(Tare3 has its own project list), and the scratch folders are written as `/work/...`, so the
output is byte-stable. `golden.json` holds one key per rule.
"""
import datetime as _dt
import json
import os
import sys
import tempfile
import types
from pathlib import Path

SRC, OUT = sys.argv[1], os.path.abspath(sys.argv[2])
sys.path.insert(0, SRC)

SCRATCH = os.path.realpath(tempfile.mkdtemp(prefix="tare-router-"))
HOME = os.path.join(SCRATCH, "home")
ROOT = os.path.join(SCRATCH, "code")
for folder in (HOME, ROOT):
    os.makedirs(folder)
os.environ["SWARM_HOME"] = HOME
os.environ["TARE_HOME"] = HOME
os.environ["TARE_PROJECTS_ROOT"] = ROOT
for name in ("SWARM_SUPERVISOR", "TARE_STATION", "TARE_ROUTER_MODEL"):
    os.environ.pop(name, None)

NOW = _dt.datetime(2026, 12, 21, 9, 30, 0, tzinfo=_dt.timezone.utc)
_RealDateTime = _dt.datetime


class FrozenDateTime(_RealDateTime):
    @classmethod
    def now(cls, tz=None):
        return NOW if tz else NOW.replace(tzinfo=None)


_dt.datetime = FrozenDateTime

from swarm import routelog, router  # noqa: E402

router.datetime = FrozenDateTime

golden = {}

# --- the word list -----------------------------------------------------------

WORDS = ["Note", "parity", "tare", "walk", "legacy", "olive", "grove"]
words_file = os.path.join(SCRATCH, "words")
Path(words_file).write_text("\n".join(WORDS) + "\n")
router.WORDS_FILE = words_file
ASKED = ["note", "notes", "Parity", "tare", "walked", "walking", "boxes", "vive", "xs", "zzz", "olivegrove"]
golden["ordinary"] = {
    "words": WORDS,
    "cases": [{"word": word, "ordinary": router._ordinary(word)} for word in ASKED],
}
router.WORDS_FILE = os.path.join(SCRATCH, "no-such-list")
router._ORDINARY_CACHE.clear()
golden["ordinary"]["without_a_list"] = router._ordinary("vive")
router.WORDS_FILE = words_file
router._ORDINARY_CACHE.clear()

# --- known projects, as Tare3 hands them over --------------------------------


def project(name, path=None, live=0, last=None, titles=()):
    return {"name": name, "path": path or os.path.join(ROOT, name), "live_sessions": live,
            "last_active": last, "titles": list(titles)}


KNOWN = [
    project("vive", live=2, titles=["Guest list import", "Fix the RSVP mailer", "Seating chart", "A fourth"]),
    project("tare", live=1, last="2026-12-20T18:00:00+00:00"),
    project("dough-tax", last="2026-12-19T08:00:00+00:00", titles=["x" * 100]),
    project("parity", last="2026-11-02T08:00:00+00:00"),
    project("mapa/legacy", path=os.path.join(ROOT, "mapa", "legacy")),
    project("vault/legacy", path=os.path.join(ROOT, "vault", "legacy")),
    project("olive-grove"),
    project("h2o"),
    project("it's", path=os.path.join(ROOT, "its")),
]
for known in KNOWN:
    os.makedirs(known["path"], exist_ok=True)
os.makedirs(os.path.join(KNOWN[0]["path"], ".git"))
os.makedirs(os.path.join(KNOWN[0]["path"], "src", "mail"))

current = {"known": KNOWN}
discover = router._known
router._known = lambda with_titles=False: [dict(p) for p in current["known"]]

golden["constants"] = {
    "MODEL_PROMPT": router.MODEL_PROMPT,
    "APPROACH_PROMPT": router.APPROACH_PROMPT,
    "APPROACHES": list(router.APPROACHES),
    "GENERIC": sorted(router._GENERIC),
    "SLUG_STOP": sorted(router._SLUG_STOP),
    "MODEL_PROJECTS": router.MODEL_PROJECTS,
    "MAX_CANDIDATES": router.MAX_CANDIDATES,
    "PROMPT_CHARS": router.PROMPT_CHARS,
    "APPROACH_MIN_WORDS": router.APPROACH_MIN_WORDS,
    "STAGES": list(routelog.STAGES),
}
golden["known"] = KNOWN

# --- names, as `_known` gives them -------------------------------------------

LIVE = [
    ("/work/code/tare", "busy", 0.0),
    ("/work/code/tare", "idle", 600.0),
    ("/work/code/vive", "idle", 30.0),
    ("/work/code/mapa/legacy", "idle", 7200.0),
    ("/work/code/vault/legacy", "idle", 86400.0),
    ("/work/code/api", "idle", 90000.0),
    ("/work/other/API", "idle", 99000.0),
    ("/work/api/api", "idle", 99500.0),
]
real = (router._live, router._home_repo, router._is_project, router.paths.projects_dir)
router._live = lambda **kw: [types.SimpleNamespace(cwd=cwd, status=status, status_age=age, title="")
                             for cwd, status, age in LIVE]
router._home_repo = lambda cwd: cwd
router._is_project = lambda path: True
router.paths.projects_dir = lambda: Path(SCRATCH) / "no-projects"
router._known = discover
stamp = NOW.timestamp()
golden["names"] = {
    "rows": [{"path": cwd, "at": stamp if status != "idle" else stamp - age} for cwd, status, age in LIVE],
    "projects": router.projects(),
}
router._live, router._home_repo, router._is_project, router.paths.projects_dir = real
router._known = lambda with_titles=False: [dict(p) for p in current["known"]]

# --- rules --------------------------------------------------------------------

NAMED = [
    "fix the dough tax import", "dough-tax is slow", "doughtax", "ask seb@tare about it",
    "look at tare-console", "see docs/tare/notes.md", "tare's README is stale", "(tare).",
    "`tare` needs a release", "the legacy importer", "mapa/legacy needs a migration",
    "compare vive with tare", "olive grove and olivegrove", "H2O, then parity", "fix the app",
    "it's broken", "TARE and Vive", "dough tax tare",
]
golden["named"] = [{"prompt": prompt, "named": [p["name"] for p in router._named(prompt, KNOWN)]}
                   for prompt in NAMED]
golden["distinctive"] = [{"name": name, "distinctive": router._distinctive(name)}
                         for name in ["tare", "vive", "dough-tax", "h2o", "parity", "mapa/legacy", "--", "Notes"]]

STARTS = [
    "start a new project for my bakery", "Create a brand-new app called crumb", "make me a new cli",
    "set up our new internal web app", "setup a new site", "add a new website section",
    "create a new endpoint", "spin up a new tiny little game", "build the new really very long named tool",
    "initialise a new repository", "a new project would be nice",
]
golden["starts_new"] = [{"prompt": prompt, "starts": bool(router._STARTS_NEW.search(prompt))}
                        for prompt in STARTS]
NEW_NAMES = [
    "create a new app called the crumb shop", 'start a new project named "Crumb Shop"',
    "create a new app called crumb and deploy it", "create a new app called Crumb for my bakery",
    "create a new app called the", "start a new project for tracking sourdough starters at home",
    "create a new app", "make a new tool called `flour.power`", "start a new project called x-1 that\nsings",
]
golden["new_name"] = [{"prompt": prompt, "name": router._new_name(prompt)} for prompt in NEW_NAMES]
golden["slugify"] = [{"text": text, "limit": limit, "slug": router._slugify(text, limit=limit)}
                     for text, limit in [("Crumb Shop Deluxe Edition Five Six Seven", 6),
                                         ("the a an", 4), ("x" * 60, 4), ("Rye & Co.", 4)]]
os.makedirs(os.path.join(ROOT, "crumb"))
os.makedirs(os.path.join(ROOT, "crumb-2"))
golden["root_entries"] = sorted(os.listdir(ROOT))
golden["proposed"] = [{"name": name, "proposed": list(router._proposed(name, KNOWN))}
                      for name in ["crumb", "tare", "fresh", "TARE"]]

TARGETS = [
    "", "  ", "vive", "VIVE", "Dough Tax", "doughtax", "legacy", "mapa/legacy", "vi", "nothing",
    "./vive", "../x", "docs/vive", os.path.join(ROOT, "vive"), os.path.join(ROOT, "vive", "src", "mail"),
    "its",
]
golden["resolve_target"] = []
for target in TARGETS:
    hits, how = router._resolve_target(target, KNOWN)
    golden["resolve_target"].append({"target": target, "hits": [p["name"] for p in hits], "how": how})
golden["near"] = [{"target": target, "near": [p["name"] for p in router._near(target, KNOWN)]}
                  for target in ["leg", "tax", "", "zzz", "o"]]

# --- the model's prompt and answer -------------------------------------------

golden["build_prompt"] = [
    {"prompt": prompt, "known": count, "named": named,
     "text": router.build_prompt(prompt, KNOWN[:count], [p for p in KNOWN if p["name"] in named])}
    for prompt, count, named in [
        ("why is the import slow", len(KNOWN), []),
        ("compare parity with dough-tax", len(KNOWN), ["parity", "dough-tax"]),
        ("anything", 0, []),
        ("p" * 5000, 2, ["vive"]),
    ]
]
MANY = [project(f"proj-{n}", path=f"/work/many/proj-{n}") for n in range(45)]
golden["build_prompt_many"] = router.build_prompt("which one", MANY, [])

PARSE = [
    '{"choice": "project", "project": "vive"}', 'Sure:\n```json\n{"choice": "none"}\n```',
    'broken {"choice": "project", then {"choice": "none"}', "no object", "[1, 2]", '{"a": {"b": "}"}} tail',
    "", '{"choice": "unsure"} {"choice": "project"}',
]
golden["parse"] = [{"output": output, "parsed": router.parse(output)} for output in PARSE]

# --- decisions ----------------------------------------------------------------


def decide(prompt, target=None, forced=False, raw="unasked", known=None):
    current["known"] = KNOWN if known is None else known
    asked = []

    def ask(question, **kw):
        asked.append(question)
        if raw == "raises":
            raise RuntimeError("timed out")
        return raw

    decision = router._decide(prompt, target, forced, ask)
    current["known"] = KNOWN
    decision.setdefault("project", None)
    decision.setdefault("path", None)
    return {"prompt": prompt, "target": target, "forced": forced, "raw": raw,
            "known": None if known is None else [p["name"] for p in known],
            "asked": asked[0] if asked else None, "decision": decision}


def says(**answer):
    return json.dumps(answer)


golden["decide"] = [
    decide(""),
    decide("", target="vive", forced=True),
    decide("ship it", target="vive", forced=True),
    decide("ship it", target="Dough Tax", forced=True),
    decide("ship it", target="legacy", forced=True),
    decide("ship it", target="leg", forced=True),
    decide("ship it", target="it's", forced=True),
    decide("ship it", target='say "hi"', forced=True),
    decide("ship it", target="nothing", forced=True),
    decide("ship it", target="./vive", forced=True),
    decide("ship it", target=os.path.join(ROOT, "vive", "src", "mail"), forced=True),
    decide("fix the dough tax import"),
    decide("vive needs a new mailer"),
    decide("start a new project called crumb shop"),
    decide("create a new app called tare two"),
    decide("start a new project for vive's guests", raw=says(choice="unsure", why="it names vive.")),
    decide("hello there", known=[]),
    decide("start a new project", known=[]),
    decide("tare is slow", raw=None),
    decide("tare is slow", raw="raises"),
    decide("tare is slow", raw=5),
    decide("tare is slow", raw="not json"),
    decide("tare is slow", raw=says(choice="maybe")),
    decide("why is the import slow", raw=says(choice="project", project="Dough-Tax",
                                                candidates=["vive", "dough-tax", "nope", "VIVE"],
                                                why="  the import\nlives there.. ")),
    decide("why is the import slow", raw=says(choice="project", project="vive")),
    decide("why is the import slow", raw=says(choice="project", project="ghost", candidates=["tare"])),
    decide("tare or parity", raw=says(choice="project", project=None, candidates=["tare", "h2o"])),
    decide("why is the import slow", raw=says(choice="project", project=7)),
    decide("something fresh", raw=says(choice="new", new_name="Rye Bread Timer App With Extra Words",
                                       candidates=["vive"], why="none of them")),
    decide("something fresh and unnamed", raw=says(choice="new")),
    decide("what is a monad", raw=says(choice="none", why="a general question")),
    decide("what is a monad", raw=says(choice="none")),
    decide("tare or parity", raw=says(choice="unsure", candidates=["h2o", "tare"], why="two fit")),
    decide("which of them", raw=says(choice="unsure")),
    decide("which of them", raw=says(choice="unsure", candidates=["h2o"])),
    decide("which of them", raw="Here you go: " + says(choice="UNSURE ", why=["a", 1])),
]

# With no folder that holds the projects, work for no project is not routed.
os.environ["TARE_PROJECTS_ROOT"] = os.path.join(SCRATCH, "gone")
golden["decide_without_root"] = [
    decide("hello there", known=[]),
    decide("what is a monad", raw=says(choice="none", why="a general question")),
]
os.environ["TARE_PROJECTS_ROOT"] = ROOT

# --- approach -------------------------------------------------------------------


def approach(prompt, raw="unasked"):
    asked = []

    def ask(question, **kw):
        asked.append(question)
        return raw

    name, why = router.approach(prompt, ask=ask)
    return {"prompt": prompt, "raw": raw, "asked": asked[0] if asked else None,
            "approach": name, "why": why}


LONG = "rework the importer so every row is validated before it is written to the ledger"
golden["approach"] = [
    approach("use a workflow to migrate every endpoint"),
    approach("ralph this until the types pass"),
    approach("keep going until lint is clean"),
    approach("best of 3 on the parser"),
    approach("make three different attempts at the cache"),
    approach("do it in its own worktree"),
    approach("fix it test-first"),
    approach("get it reviewed once it works"),
    approach("research the options in parallel"),
    approach("plan it first, then build"),
    approach("fix the typo in the README"),
    approach(""),
    approach(LONG, raw=None),
    approach(LONG, raw="nonsense"),
    approach(LONG, raw=says(approach="TDD ", learn=True, why="a bug\nto pin")),
    approach(LONG, raw=says(approach="plan", learn="yes", why="wide")),
    approach(LONG, raw=says(approach="direct", learn=False)),
    approach(LONG, raw=says(approach="vibes", learn=True)),
    approach("p " * 3000, raw=says(approach="recursive")),
]

# --- whole routes, and the line each leaves in the log -----------------------

ids = iter(f"{n:012x}" for n in range(0xA1B2C3D4E5F6, 0xA1B2C3D4E5F6 + 100))
router.uuid.uuid4 = lambda: types.SimpleNamespace(hex=next(ids) + "0" * 20)
router._knowledge = lambda prompt, project: []


def route(prompt, target=None, raw=None, how=None):
    made = router.route(prompt, target=target, ask=lambda q, **kw: raw,
                        approach_ask=lambda q, **kw: how)
    return {"prompt": prompt, "target": target, "raw": raw, "how": how, "route": made.to_dict()}


golden["route"] = [
    route("@vive fix the RSVP mailer"),
    route("@VIVE"),
    route("@viv fix the RSVP mailer"),
    route("@dataclass fields are wrong", raw=says(choice="unsure")),
    route("@README.md what does this say", raw=says(choice="none", why="a question about a file")),
    route("  fix the dough tax import  ", target="tare"),
    route("fix the dough tax import, and plan it first"),
    route(LONG + " in dough-tax", how=says(approach="review", learn=True, why="money")),
    route(LONG, raw=None, how=says(approach="review", learn=True, why="money")),
    route("start a new project called crumb shop and keep going until the tests pass"),
    route("naïve café ☕ for h2o"),
    route("@it's ship it"),
]
log = (Path(HOME) / "swarm" / "routes.jsonl").read_text(encoding="utf-8")
golden["route_log"] = {"text": log, "recent": routelog.recent(3), "all": routelog.recent(10**9)}

text = json.dumps(golden, ensure_ascii=False, indent=1, sort_keys=True)
text = text.replace(ROOT, "/work/code").replace(SCRATCH, "/work/scratch")
Path(OUT, "golden.json").write_text(text + "\n", encoding="utf-8")
print(f"wrote {OUT}/golden.json")
