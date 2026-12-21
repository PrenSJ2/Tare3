"""Build golden fixtures for packages/tare-library from the Python tare itself.

Usage: python3 -I gen.py <python-src-dir> <out-dir>
Every clock and id the Python reads is frozen so the output is byte-stable.
"""
import datetime as _dt
import json
import os
import shutil
import sys
import types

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

listing = {
    "pending": [{"id": p.id, "kind": p.kind, "text": p.text, "also": [a["id"] for a in p.also]}
                for p in proposals.pending()],
}
os.environ["TARE_HOME"] = before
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
print("ok", ids)
