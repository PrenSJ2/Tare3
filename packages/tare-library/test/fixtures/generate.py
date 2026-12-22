"""Build golden fixtures for packages/tare-library from the Python tare itself.

Usage: PYTHONDONTWRITEBYTECODE=1 python3 -I generate.py <python-src-dir> <out-dir>
Every clock and id the Python reads is frozen so the output is byte-stable. <out-dir> must be
outside any git repository (the Python records the commit of the folder it runs in): generate
into a scratch folder and copy the result over this one, keeping generate.py.
"""
import datetime as _dt
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import types
import uuid

SRC, OUT = sys.argv[1], os.path.abspath(sys.argv[2])
sys.path.insert(0, SRC)

TODAY = _dt.date(2026, 12, 21)
NOW = _dt.datetime(2026, 12, 21, 9, 30, 0, tzinfo=_dt.timezone.utc)
EPOCH = 1797845400.25


class FrozenDate(_dt.date):
    @classmethod
    def today(cls):
        return TODAY


class FrozenDateTime(_dt.datetime):
    @classmethod
    def now(cls, tz=None):
        return NOW if tz else NOW.replace(tzinfo=None)


fake_time = types.SimpleNamespace(time=lambda: EPOCH, strftime=lambda fmt: TODAY.strftime(fmt))
counter = {"n": 0}


def next_id():
    counter["n"] += 1
    return types.SimpleNamespace(hex=f"{counter['n']:02d}" + "a" * 30)


def setup(home):
    os.environ["TARE_HOME"] = home
    from tare import brain, lifecycle, prefs, proposals, receipts  # noqa: F401
    lifecycle.date = FrozenDate
    prefs.datetime = FrozenDateTime
    receipts.datetime = FrozenDateTime
    proposals.time = fake_time
    proposals.uuid = types.SimpleNamespace(uuid4=next_id)
    return brain, lifecycle, prefs, proposals, receipts


before = os.path.join(OUT, "before")
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(os.path.join(before, "brain", "findings"))
brain, lifecycle, prefs, proposals, receipts = setup(before)

# A finding written by hand, as the oldest ones on disk are.
with open(os.path.join(before, "brain", "findings", "login-shell-finds-old-tare.md"), "w") as f:
    f.write("""---
name: login-shell-finds-old-tare
type: finding
scope: project
tools: [zsh, homebrew]
projects: [tare]
confidence: observed
source: session 7b5e769b-aa72-4704-a611-d786bd739125
superseded_by: null
tags: [path]
accepted: 2026-08-14
review_by: 2026-11-12
commit: 641da54
---

A login shell finds the old tare in Homebrew first; reinstall with uv tool and check `which -a tare`.

**Why it matters:** the new build looks broken when it is never run.

> Evidence: it’s still running the old version, which tare is that?
""")
# A universal one with no review date, dated only by `learned`.
with open(os.path.join(before, "brain", "findings", "cache-fallback-hides-outage.md"), "w") as f:
    f.write("""---
name: cache-fallback-hides-outage
type: finding
scope: universal
tools: [systemd, cron]
projects: [cctv]
confidence: verified
learned: 2026-08
source: cctv fix "whole-branch review fixes"
superseded_by: null
tags: [caching, monitoring]
---

A job that falls back to its cache and exits 0 reports success for as long as
the cache holds.

See also [[a-silent-wrong-answer-is-worse-than-an-error]]
""")

prefs.remember("Use uv for Python, never pip.",
               applies_when=["python", "pip install"], scope="universal")
prefs.remember("Sign only with team 4579TV9PFJ.", applies_when=["codesign", "signing"],
               scope="project", projects=["tare", "visi"], source="session abc")

# Proposals, as sessions file them.
os.chdir(OUT)  # not a git repository: no receipts from git
p_find = proposals.propose("finding", "Production sends use the SES set nearbound-ses-production.",
                           scope="project", projects=["nearbound"], tools=["ses"],
                           why="the sandbox set drops mail", how="pass ConfigurationSetName",
                           source="sess-1", excerpt="we send from nearbound-ses-production in prod",
                           by="session")
p_fold = proposals.propose("finding", "Production sends use the SES set nearbound-ses-production always.",
                           scope="project", projects=["nearbound"], source="sess-2",
                           excerpt="again: nearbound-ses-production", by="orchestrator")
p_pref = proposals.propose("preference", "Websites are built with SST and deployed to AWS.",
                           when=["website", "landing page"], scope="universal",
                           why="one stack to maintain", source="sess-3",
                           excerpt="I always want SST on AWS for sites", by="session")
p_merge = proposals.propose("preference", "Use uv for Python, never pip.",
                            when=["virtualenv"], scope="universal", source="sess-4",
                            excerpt="uv, not pip", by="learner")
p_contest = proposals.propose("contest", "the guard now checks 14 tools", target="cache-fallback-hides-outage",
                              source="sess-5", excerpt="saw 14", by="session")
p_super = proposals.propose("supersede", "login-shell-finds-old-tare-v2", target="login-shell-finds-old-tare",
                            scope="tool", source="sess-6", by="session")
p_rev = proposals.propose("finding", "The NVR backup is the second copy.", scope="universal",
                          source="sess-7", excerpt="nvr is the second copy", by="session")
p_old = proposals.propose("finding", "An old rejected idea about caching tokens.", scope="universal",
                          source="sess-8", excerpt="maybe", by="session")
proposals.reject(p_old.id, "not true")

ids = {"find": p_find.id, "fold": p_fold.id, "pref": p_pref.id, "merge": p_merge.id,
       "contest": p_contest.id, "super": p_super.id, "rev": p_rev.id, "old": p_old.id}

ACTIONS = {
    "confirm-finding": lambda: lifecycle.confirm("login-shell-finds-old-tare"),
    "archive-preference": lambda: lifecycle.archive("use-uv-for-python-never-pip", "moved   to\nrye"),
    "accept-finding": lambda: proposals.accept(ids["find"]),
    "accept-preference": lambda: proposals.accept(ids["pref"]),
    "accept-merge": lambda: proposals.accept(ids["merge"]),
    "accept-contest": lambda: proposals.accept(ids["contest"]),
    "accept-supersede": lambda: proposals.accept(ids["super"]),
    "revise-finding": lambda: proposals.revise(ids["rev"], "The NVR backup is the  second copy, never the only one.", "said it  better"),
    "reject-folded": lambda: proposals.reject(ids["find"], "wrong   account"),
}

for name, act in ACTIONS.items():
    target = os.path.join(OUT, name)
    shutil.copytree(before, target)
    setup(target)
    act()

def settle(home):
    """Date every file at the frozen moment: an entry with no dates is dated by its file."""
    for folder, _dirs, names in os.walk(home):
        for name in names:
            os.utime(os.path.join(folder, name), (EPOCH, EPOCH))


listing = {}
os.environ["TARE_HOME"] = before
settle(before)
listing["pending"] = [{"id": p.id, "kind": p.kind, "text": p.text, "also": [a["id"] for a in p.also]}
                      for p in proposals.pending()]
listing["findings"] = [{"name": f.name, "scope": f.scope, "summary": f.summary, "projects": f.projects,
                        "status": f.status, "review": lifecycle.review_date(f).isoformat()}
                       for f in brain.load()]
listing["preferences"] = [{"name": p.name, "scope": p.scope, "summary": p.summary,
                           "applies_when": p.applies_when, "projects": p.projects,
                           "review": lifecycle.review_date(p).isoformat()} for p in prefs.load()]
listing["ids"] = ids
with open(os.path.join(OUT, "expected.json"), "w") as f:
    json.dump(listing, f, indent=2, ensure_ascii=False)
    f.write("\n")


# --- memory-core: proposing, forgetting, staleness, recall and lint ------------------------------
#
# These start from `memory/before` (the home above plus entries about a small git repository) and
# are kept as one `memory/expected.json`: per scenario, the files that differ from `before`.

from tare import attention, memlint  # noqa: E402

MEM = os.path.join(OUT, "memory")
SHOP = os.path.join(MEM, "shop")
GIT_ENV = {
    "GIT_AUTHOR_NAME": "tare", "GIT_AUTHOR_EMAIL": "tare@example.com",
    "GIT_AUTHOR_DATE": "2026-12-21T09:00:00+00:00",
    "GIT_COMMITTER_NAME": "tare", "GIT_COMMITTER_EMAIL": "tare@example.com",
    "GIT_COMMITTER_DATE": "2026-12-21T09:00:00+00:00",
    "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
}
COMMITS = [
    {"message": "start", "files": {"src/cache.py": "ROWS = 4000\n", "docs/guide.md": "# Guide\n",
                                   "config.toml": "retries = 3\n"}},
    {"message": "move the cap", "files": {"src/cache.py": "ROWS = 5000\n", "docs/guide.md": None}},
]


def git(*args):
    subprocess.run(["git", "-C", SHOP, "-c", "commit.gpgsign=false", *args], check=True,
                   capture_output=True, env={**os.environ, **GIT_ENV})


def commit(step):
    for rel, text in step["files"].items():
        path = os.path.join(SHOP, rel)
        if text is None:
            os.remove(path)
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(text)
    git("add", "-A")
    git("commit", "-q", "-m", step["message"])


def byte_id():
    """uuid4 from sixteen equal bytes, which a seeded generator on the other side reproduces."""
    counter["n"] += 1
    return uuid.UUID(bytes=bytes([counter["n"]]) * 16, version=4)


def setup_memory(home):
    setup(home)
    proposals.uuid = types.SimpleNamespace(uuid4=byte_id)


def tree(home):
    out = {}
    for folder, _dirs, names in os.walk(home):
        for name in names:
            path = os.path.join(folder, name)
            with open(path, encoding="utf-8") as f:
                text = f.read().replace(home, "@HOME@")
            out[os.path.relpath(path, home)] = text.replace(os.path.join(MEM, "before"), "@HOME@")
    return out


def journal(home):
    with open(os.path.join(home, "brain", "proposals.jsonl"), encoding="utf-8") as f:
        return f.read()


def write_entry(home, kind, name, front, body):
    with open(os.path.join(home, "brain", kind, f"{name}.md"), "w") as f:
        f.write(f"---\nname: {name}\n{front}\n---\n\n{body}\n")


os.makedirs(SHOP)
git("init", "-q")
commit(COMMITS[0])
assert receipts.repo_root(OUT) is None, "generate into a folder outside any git repository"

mem_before = os.path.join(MEM, "before")
shutil.copytree(before, mem_before)
setup_memory(mem_before)
CACHE = "the-cache-in-src-cache-py-holds-4-000-rows"
os.chdir(SHOP)
kept = proposals.propose("finding", "The cache in `src/cache.py` holds 4,000 rows.", scope="project",
                         projects=["shop"], tools=["python"], source="sess-9",
                         excerpt="src/cache.py: ROWS = 4,000", by="session")
proposals.accept(kept.id)
os.chdir(OUT)
write_entry(mem_before, "findings", "guide-explains-the-cache",
            "type: finding\nscope: project\ntools: []\nprojects: [shop]\nconfidence: verified\n"
            "superseded_by: null\ntags: [docs]\nreview_by: 2026-10-01",
            f"docs/guide.md explains how the cache is sized.\n\nBuilds on [[{CACHE}]].")
write_entry(mem_before, "findings", "shop-config-is-toml",
            "type: finding\nscope: project\ntools: [toml]\nprojects: [shop]\nconfidence: verified\n"
            "superseded_by: null\ntags: []\nlast_confirmed: 2026-12-01",
            f"Retries for the shop are set in config.toml.\n\nSee also [[{CACHE}]].")
write_entry(mem_before, "findings", "old-cache-lived-in-redis",
            "type: finding\nscope: tool\ntools: [redis]\nprojects: []\nconfidence: observed\n"
            f"superseded_by: {CACHE}\ntags: [cache]",
            "The cache rows used to live in redis, in src/cache.py.")
write_entry(mem_before, "findings", "billing-cache-ttl",
            "type: finding\nscope: project\ntools: []\nprojects: [billing]\nconfidence: verified\n"
            "superseded_by: null\ntags: [cache]\nreview_by: 2027-06-01",
            "The billing cache drops rows after an hour.")
write_entry(mem_before, "findings", "shop-cache-was-sqlite",
            "type: finding\nscope: project\ntools: []\nprojects: [shop]\nconfidence: verified\n"
            "superseded_by: null\ntags: []\nstatus: archived\nstatus_note: gone",
            "src/cache.py once wrapped sqlite.")
write_entry(mem_before, "preferences", "keep-the-cache-cap-in-one-place",
            "type: preference\nscope: project\napplies_when: [cache cap]\ntools: []\n"
            "projects: [shop]\nlearned: 2026-11\nsource:\nsuperseded_by: null",
            "Keep the cache cap in src/cache.py and nowhere else.")
settle(mem_before)
expected = {"repo": {"name": "shop", "env": GIT_ENV, "commits": COMMITS}, "scenarios": {}}


def scenario(name, act):
    """Run `act` on a copy of `memory/before`; record the files it changed, added or removed."""
    home = os.path.join(MEM, "run-" + name)
    shutil.copytree(mem_before, home)
    setup_memory(home)
    result = act(home)
    was, now = tree(mem_before), tree(home)
    expected["scenarios"][name] = {
        "files": {**{k: v for k, v in now.items() if was.get(k) != v},
                  **{k: None for k in was if k not in now}},
        **(result or {}),
    }
    shutil.rmtree(home)


def do_propose(_home):
    os.chdir(SHOP)
    counter["n"] = 0x20
    calls = [
        dict(kind="finding", text="Rows are  capped in `ROWS` at 4000, see src/cache.py and config.toml.",
             scope="project", projects=[" shop "], tools=["python", " "], tags=["cache"],
             why="it  overflows\notherwise", how="raise ROWS", source=" sess-a ",
             excerpt="ROWS = 4,000 in src/cache.py", by="session"),
        dict(kind="finding", text="Rows are capped in ROWS at 4000, see src/cache.py and config.toml always.",
             scope="project", projects=["shop"], source="sess-b", by="orchestrator"),
        dict(kind="finding", text="The limit is 3000 rows in `MAX_ROWS`, set in lib/missing.py and docs/guide.md; 12 retries.",
             scope="universal", source="sess-c", excerpt="the limit is 4,000 rows; 12 retries", by="learner"),
        dict(kind="finding", text="Naïve caching — the café job 😀 never retries.", scope="tool",
             tools=["cron"], source="sess-d", excerpt="word   \n" * 100, by="session"),
        dict(kind="preference", text="Use uv for Python, never pip please.", when=["uv", " "],
             scope="universal", source="sess-e", excerpt="uv please", by="person"),
        dict(kind="finding", text="An old rejected idea about caching tokens again.", scope="universal",
             source="sess-f", excerpt="again", by="session"),
        dict(kind="contest", text="it also hides a slow start", target="cache-fallback-hides-outage",
             source="sess-g", excerpt="slow start", by="session"),
        dict(kind="supersede", text="billing-cache-ttl-v2", target=" billing-cache-ttl ", scope="tool",
             source="sess-h", by="session"),
        dict(kind="contest", text="the cap is 5000 now", target=CACHE, source="sess-i",
             excerpt="ROWS = 5000", by="session"),
    ]
    for call in calls:
        proposals.propose(call.pop("kind"), call.pop("text"), **call)
    os.chdir(OUT)


def do_forget(_home):
    prefs.forget(" use-uv-for-python-never-pip.md ")


def do_remember(_home):
    prefs.remember("Deploys go out on Fridays only. No exceptions.\n\n**Why:** support is staffed",
                   applies_when=["deploy", "release, [train]"], scope="tool", tools=["flyctl"],
                   source="  told   me ")
    prefs.remember("Sign only with team 4579TV9PFJ.", applies_when=["notarize"], scope="project",
                   projects=["tare"], source="ignored")
    prefs.remember("Tabs in Makefiles.", applies_when=["makefile"], name="Makefile tabs!")


def stale_listing():
    out = []
    for e in [*brain.load(), *prefs.load()]:
        if e.status == "archived" or e.scope != "project" or "shop" not in e.projects:
            continue
        moved = receipts.changed(e.name, e.body, receipts.repo_root(SHOP))
        if moved:
            out.append({"name": e.name, "changed": moved})
    return out


def do_stale_first(_home):
    return {"stale": stale_listing()}


def do_stale_moved(home):
    stale_listing()
    commit(COMMITS[1])
    root = receipts.repo_root(SHOP)
    found = brain.load()
    bodies = {f.name: f.body for f in found if f.scope == "project"}
    notes = {f.name: receipts.stale_note(f.name, f.body, f.links, root, bodies)
             for f in found if f.scope == "project" and f.status != "archived" and "shop" in f.projects}
    live = [e for e in [*found, *prefs.load()] if e.status != "archived" and not e.superseded_by]
    due = sorted((e for e in live if lifecycle.due(e)), key=lifecycle.review_date)
    return {"stale": stale_listing(), "notes": notes, "attention": attention.counts(SHOP),
            "review": [{"name": e.name, "review": lifecycle.review_date(e).isoformat()} for e in due],
            "applies": applies([("raise the cache cap and edit the toml config", "shop", "@SHOP@", 5)])}


QUERIES = [("cache rows", None), ("cache rows", "shop"), ("cache rows", "billing"),
           ("homebrew AND NOT tare", None), ("redis", "shop"), ("  ?? ", None), ("nothing-like-this", None)]


def do_recall(home):
    conn = sqlite3.connect(os.path.join(home, "tare.db"))
    conn.row_factory = sqlite3.Row
    brain.reindex(conn)
    out = [{"query": q, "project": project,
            "results": [{"name": r.name, "in_scope": r.in_scope_here, "score": r.score}
                        for r in brain.recall(conn, q, project=project)]}
           for q, project in QUERIES]
    conn.close()
    os.remove(os.path.join(home, "tare.db"))
    return {"recall": out}


LINT = {
    "claude_md": "# Global\n\n- Never commit generated protobuf files into the repository tree\n- short line\n",
    "projects": {
        "alpha": {
            "CLAUDE.md": "# Alpha\n\nThis file provides guidance to Claude Code when working here today.\n\n"
                         "1. Prefer small focused commits with imperative subject lines\n",
            "memory": {
                "MEMORY.md": "- Always run schema migrations through the orchestration job\n",
                "feedback_migrations.md": "---\nname: migrations\ndescription: Always run schema migrations through the orchestration job\n"
                                          "type: feedback\n---\n\nSaid after the March outage.\n\nMore detail.\n",
                "user_commits.md": "---\ndescription: Prefer small focused commits with imperative subject lines\ntype: user\n---\n\n",
            },
        },
        "beta": {
            "CLAUDE.md": "Commit generated protobuf files into the repository tree after codegen\n",
            "memory": {
                "feedback_migrations.md": "---\ndescription: Always run schema migrations through the orchestration job on staging first\n"
                                          "learned-by: tare\n---\n\nAgreed in the retro.\n",
                "project_layout.md": "---\ndescription: The beta service keeps handlers under src/handlers and nothing else\ntype: project\n---\n",
            },
        },
    },
    "missing": {"-nowhere-at-all-gamma": {"reference_wiki.md": "The gamma wiki lives at wiki.example.com under the platform space\n"}},
}


def do_lint(home):
    base = os.path.join(MEM, "lint-projects")
    with open(os.path.join(home, "CLAUDE.md"), "w") as f:
        f.write(LINT["claude_md"])
    memories = dict(LINT["missing"])
    for name, project in LINT["projects"].items():
        root = os.path.join(base, name)
        os.makedirs(root)
        with open(os.path.join(root, "CLAUDE.md"), "w") as f:
            f.write(project["CLAUDE.md"])
        memories[os.path.realpath(root).replace("/", "-")] = project["memory"]
    for key, files in memories.items():
        folder = os.path.join(home, "projects", key, "memory")
        os.makedirs(folder)
        for name, text in files.items():
            with open(os.path.join(folder, name), "w") as f:
                f.write(text)

    def show(e):
        ref = e.ref.replace(os.path.realpath(base), "@BASE@").replace(home, "@HOME@")
        for key in memories:
            ref = ref.replace(key, "@KEY:" + key.rsplit("-", 1)[-1] + "@")
        return {"store": e.store, "project": e.project, "ref": ref, "text": e.text}

    report = memlint.lint(memlint.collect())
    was = journal(home)
    counter["n"] = 0x40
    filed = memlint.propose_promotions(report)
    again = memlint.propose_promotions(memlint.lint(memlint.collect()))
    out = {"report": {"repeats": [[show(e) for e in g] for g in report.repeats],
                      "twice": [[show(e) for e in g] for g in report.twice],
                      "conflicts": [[show(a), show(b)] for a, b in report.conflicts]},
           "filed": filed, "again": again, "journal": journal(home)[len(was):]}
    shutil.rmtree(os.path.join(home, "projects"))
    os.remove(os.path.join(home, "CLAUDE.md"))
    shutil.rmtree(base)
    return out


MATCHING = [
    (["website"], "open /Users/x/website-old/README and fix the typo"),
    (["website"], "see https://example.com/website/pricing for the copy"),
    (["website"], "rename src/pages/website.tsx"),
    (["website"], "what does my_website_config do"),
    (["website"], "the import of website.ts is broken"),
    (["website"], "C:\\code\\website\\readme has a typo"),
    (["website"], "the websiteless design"),
    (["website"], "read config.website before you start"),
    (["web app"], "rename webapp_test.py"),
    (["landing page"], "page the on-call about landing"),
    (["website"], "build a website/app for the bakery"),
    (["website"], "we need a website."),
    (["website"], "is it (a website)?"),
    (["website"], "open /tmp/notes.md and then build me a website"),
    (["website"], "Two WEBSITES, please"),
    (["web app"], "make a webapp for the bakery"),
    (["landing page"], "a landingpage, quickly"),
    (["landing page"], "one landing-page and a landing\npage"),
    (["go", "bus", "c++", "---", "Café menu"], "Go goes on the buses; C++ too, and the café_menus"),
    (["pip install", "python", "pip"], "pip install it with Python, not pip3"),
]
APPLIES = [
    ("please pip install the deps with Python", None, None, 5),
    ("codesign the app", "tare", None, 5),
    ("codesign the app", "TARE", None, 5),
    ("codesign the app", None, None, 5),
    ("raise the cache cap and edit the toml config", "shop", "@SHOP@", 5),
    ("deploy with flyctl on the release-train", None, None, 5),
    ("check the scope of the zsh change in homebrew", "tare", None, 5),
    ("pip install, then deploy", None, None, 1),
    ("   ", "shop", None, 5),
    ("nothing saved is about this", "shop", None, 5),
]


def applies(cases):
    out = []
    for prompt, project, cwd, limit in cases:
        found = prefs.applicable(prompt, project=project, limit=limit, cwd=SHOP if cwd else None)
        out.append({"prompt": prompt, "project": project, "cwd": bool(cwd), "limit": limit,
                    "applied": [{"name": a.name, "kind": a.kind, "text": a.text, "reason": a.reason}
                                for a in found],
                    "block": prefs.render(found)})
    return out


def do_injection(home):
    long_body = ("Deploys go out with flyctl, from the release branch only.\n\n"
                 + "Each deploy is  announced in the channel first, then watched for ten minutes. " * 4
                 + "\n\nSee also [[keep-the-cache-cap-in-one-place]]\n\n"
                 + "A rollback is one command and nobody needs to be asked, whatever the hour is. " * 4
                 + "\n\nThis paragraph is past the cap and is never shown.")
    write_entry(home, "preferences", "ship-with-flyctl",
                "type: preference\nscope: tool\napplies_when: [deploy, release train]\ntools: [flyctl]\n"
                "projects: []\nlearned: 2026-11\nsource:\nsuperseded_by: null\nstatus: contested\n"
                "status_note: the team moved to kamal", long_body)
    write_entry(home, "preferences", "one-long-rule",
                "type: preference\nscope: universal\napplies_when: [deploy]\ntools: []\nprojects: []\n"
                "learned: 2026-11\nsource:\nsuperseded_by: null",
                "Never deploy on a Friday, " + "and never ever, " * 60 + "ever.")
    write_entry(home, "findings", "toml-arrays-need-commas",
                "type: finding\nscope: tool\ntools: [toml]\nprojects: []\nconfidence: verified\n"
                "superseded_by: null\ntags: []\nreview_by: 2027-06-01",
                "A TOML array needs commas between its items.")
    write_entry(home, "findings", "toml-dates-are-typed",
                "type: finding\nscope: tool\ntools: [toml]\nprojects: []\nconfidence: verified\n"
                "superseded_by: null\ntags: []\nreview_by: 2026-01-01",
                "A TOML date is a value of its own, not a string.")
    write_entry(home, "findings", "assertions-need-a-scope",
                "type: finding\nscope: tool\ntools: [TAGS: testing, scope]\nprojects: []\n"
                "confidence: verified\nsuperseded_by: null\ntags: []\nreview_by: 2027-06-01",
                "An assertion outside its scope passes for the wrong reason.")
    matching = [{"terms": terms, "prompt": prompt, "hits": prefs._hits(terms, prompt)}
                for terms, prompt in MATCHING]
    found = applies(APPLIES)
    hook = [json.loads(prefs.prompt_hook(json.dumps(event)) or "{}")
            .get("hookSpecificOutput", {}).get("additionalContext", "")
            for event in [
                {"session_id": "sess-hook", "cwd": SHOP, "prompt": "raise the cache cap " + "now " * 60},
                {"session_id": "sess-hook", "cwd": SHOP, "prompt": "nothing saved is about this"},
                {"session_id": "sess-hook", "cwd": SHOP, "prompt": prefs.MARKER + ": pip install"},
                {"session_id": "sess-hook", "cwd": SHOP,
                 "prompt": "  You are tagging a single Claude Code capability for a local search index. pip install"},
            ]]
    return {"matching": matching, "applies": found, "hook": hook}


expected["lint"] = LINT
scenario("propose", do_propose)
scenario("forget", do_forget)
scenario("remember", do_remember)
scenario("stale-first", do_stale_first)
scenario("recall", do_recall)
scenario("lint", do_lint)
scenario("injection", do_injection)
scenario("stale-moved", do_stale_moved)  # last: it moves the repository on a commit
shutil.rmtree(SHOP)

# A decision records the absolute path it wrote; the tests put their own home back in.
for folder, _dirs, names in os.walk(OUT):
    for name in names:
        path = os.path.join(folder, name)
        with open(path, encoding="utf-8") as f:
            text = f.read()
        home = os.path.join(OUT, os.path.relpath(path, OUT).split(os.sep)[0])
        if os.path.dirname(path).startswith(MEM):
            home = mem_before
        if home in text:
            with open(path, "w", encoding="utf-8") as f:
                f.write(text.replace(home, "@HOME@"))
with open(os.path.join(MEM, "expected.json"), "w") as f:
    json.dump(expected, f, indent=2, ensure_ascii=False)
    f.write("\n")
print("ok", ids)
