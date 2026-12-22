"""Build the golden fixture for packages/tare-capabilities from the Python tare itself.

Usage: PYTHONDONTWRITEBYTECODE=1 python3 -I generate.py <python-src-dir> <golden.json>
Then format the output (`vp fmt packages/tare-capabilities/test/fixtures/golden.json`).

One file holds both halves: the `~/.claude` the Python was run against (`home`) and what it
left in `tare.db` (`expected`). The test rebuilds that home, runs the port, and compares.
The home stays clear of what the port changes on purpose (subagent transcripts, a skill
folder with no SKILL.md, a plugin with both a numbered and an `unknown` version); those have
their own tests.
"""
import datetime as _dt
import json
import os
import shutil
import sys
import tempfile
import types

SRC, OUT = sys.argv[1], os.path.abspath(sys.argv[2])
sys.path.insert(0, SRC)

HOME = os.path.realpath(tempfile.mkdtemp(prefix="tare-capabilities-"))
os.environ["TARE_HOME"] = HOME
os.environ["SWARM_HOME"] = HOME

NOW = _dt.datetime(2026, 12, 21, 9, 30, 0, 250000, tzinfo=_dt.timezone.utc)
CWD = "/Users/me/Code/acme app"


def skill(name, description, body="Body.\n"):
    return f"---\nname: {name}\ndescription: {description}\n---\n\n{body}"


FILES = {
    "skills/alpha/SKILL.md": skill("alpha", "Deploys the café site to AWS with SST 🚀 and checks it."),
    "skills/beta-dir/SKILL.md": skill("alpha", "A second skill that declares the same name."),
    "skills/nofm/SKILL.md": "# Just a heading\n\nNo frontmatter here.\n",
    "skills/unclosed/SKILL.md": "---\nname: unclosed\ndescription: Never closes.\n",
    "skills/badyaml/SKILL.md": "---\nname: badyaml\ndescription: Use when: things break\n---\n",
    "skills/notmap/SKILL.md": "---\n- one\n- two\n---\n",
    "skills/yamltypes/SKILL.md": "---\nname: yes\ndescription: >\n  Folded text\n  continues here.\nmodel: opus\n---\n",
    "skills/folded-last/SKILL.md": "---\nname: folded-last\ndescription: >\n  A folded description that\n  ends the frontmatter.\n---\n\nBody.\n",
    "skills/literal-last/SKILL.md": "---\nname: literal-last\ndescription: |\n  Line one.\n  Line two.\n\n---\n",
    "skills/quoted/SKILL.md": "---\nname: \"it's quoted\"\ndescription: 'Reviews Rust code for performance: lifetimes, allocations.'\n---\n",
    # Where PyYAML and the `yaml` package disagree: a bare tab, `y` and `1e3` (text in PyYAML),
    # a control character, a tag with no constructor, and a key written twice.
    "skills/fm-tab/SKILL.md": "---\nname: fm-tab\ndescription: Has a\ttab in it.\n---\n",
    "skills/fm-tab-quoted/SKILL.md": "---\nname: fm-tab-quoted\ndescription: \"Has a\ttab in quotes.\"\nnote: |\n  and\tin a block\n# and\tin a comment\n---\n",
    "skills/fm-bare/SKILL.md": "---\nname: y\ndescription: 1e3\n---\n",
    "skills/fm-number/SKILL.md": "---\nname: 1.5\ndescription: 2026-12-21\n---\n",
    "skills/fm-bell/SKILL.md": "---\nname: fm-bell\ndescription: Rings a \x07 bell.\n---\n",
    "skills/fm-tagged/SKILL.md": "---\nname: fm-tagged\ndescription: !mine Tagged text.\n---\n",
    "skills/fm-twice/SKILL.md": "---\nname: fm-twice\ndescription: The first one.\ndescription: >\n  The second one wins.\n---\n",
    "skills/README.txt": "Not a skill.\n",
    "tools/find-skills/SKILL.md": skill("find-skills", "Finds skills that are not installed yet."),
    "agents/reviewer.md": skill("code-reviewer", "Reviews code for security problems and style."),
    "agents/plain.md": "An agent file with no frontmatter.\n",
    "agents/notes.txt": "Not an agent.\n",
    "plugins/cache/mkt/plug/1.2.0/skills/deep/inner/SKILL.md": skill("inner", "A nested plugin skill, promoted."),
    "plugins/cache/mkt/plug/1.2.0/skills/stale/SKILL.md": skill("stale", "Only in the old version."),
    "plugins/cache/mkt/plug/1.10.0/skills/top/SKILL.md": skill("top-skill", "Brainstorms product ideas before building."),
    "plugins/cache/mkt/plug/1.10.0/skills/top/references/sub/SKILL.md": skill("sub", "A reference document."),
    "plugins/cache/mkt/off/1.0.0/skills/sleepy/SKILL.md": skill("sleepy", "Belongs to a disabled plugin."),
    "plugins/cache/other/zero/0.1.0/skills/z/SKILL.md": skill("z", "Its plugin is switched off with an empty list."),
    "plugins/cache/other/noskills/1.0.0/README.md": "No skills folder.\n",
    "settings.json": json.dumps({"enabledPlugins": {"off@mkt": False, "zero@other": [], "plug@mkt": True}}),
    "vault/manifest.json": json.dumps(
        {
            "agents": {"old-agent": {"restored": False}, "restored-agent": {"restored": True}},
            "skills": {
                "lost": {"restored": False},
                "restored-skill": {"restored": True},
                "shelved": {"restored": False},
            },
        },
        indent=2,
        sort_keys=True,
    )
    + "\n",
    "vault/skills/shelved/SKILL.md": skill("shelved-declared", "Optimizes Unity game builds; shelved."),
    "vault/skills/restored-skill/SKILL.md": skill("restored-skill", "Back from the vault."),
    "vault/agents/old-agent.md": skill("old-agent", "A shelved agent."),
    "vault/agents/restored-agent.md": skill("restored-agent", "An agent back from the vault."),
}

# Invalid UTF-8 must degrade to a readable name, never raise.
BYTES = {
    "skills/badbytes/SKILL.md": b"---\nname: badbytes\ndescription: \xff\xfe bad bytes.\n---\n".hex(),
}

# [link, target]; `<home>` stands for the home's absolute path.
LINKS = [
    ["skills/link-ext", "../tools/find-skills"],
    ["skills/link-chain", "link-ext"],
    ["skills/promoted", "<home>/plugins/cache/mkt/plug/1.2.0/skills/deep/inner"],
    ["skills/dangling", "missing-target"],
    ["skills/dangling-promoted", "<home>/plugins/cache/mkt/gone/9.9.9/skills/thing"],
    ["skills/restored-skill", "<home>/vault/skills/restored-skill"],
    ["skills/loop-a", "loop-b"],
    ["skills/loop-b", "loop-a"],
    ["skills/shallow-cache", "<home>/plugins/cache/mkt"],
    ["agents/ghost.md", "nope.md"],
    ["agents/restored-agent.md", "<home>/vault/agents/restored-agent.md"],
    ["agents/outside.md", "../tools/find-skills/SKILL.md"],
    # A linked folder inside a plugin is not walked, so nothing under it is a skill.
    ["plugins/cache/mkt/plug/1.10.0/skills/linked", "../../../../../../tools"],
]


def use(tool, payload, ts):
    return {
        "type": "assistant",
        "timestamp": ts,
        "message": {"content": [{"type": "tool_use", "name": tool, "input": payload}]},
    }


def said(text):
    return {"type": "user", "message": {"content": text}}


TAG_SIGNATURE = "You are tagging a single Claude Code capability for a local search index."

TRANSCRIPTS = {
    "projects/-Users-me-Code-acme/11111111-aaaa.jsonl": [
        said("deploy the site"),
        use("Skill", {"skill": "alpha"}, "2026-12-01T10:00:00.000Z"),
        use("Skill", {"skill": "plug:top-skill"}, "2026-12-01T10:01:00.000Z"),
        use("Task", {"subagent_type": "code-reviewer", "prompt": "review"}, "2026-12-01T10:02:00.000Z"),
        use("Agent", {"subagent_type": "general-purpose", "prompt": "look"}, "2026-12-01T10:03:00.000Z"),
        use("Agent", {"subagent_type": "Explore", "prompt": "look"}, "2026-12-01T10:03:30.000Z"),
        use("Edit", {"file_path": "/Users/me/.claude/skills/alpha/références.md"}, "2026-12-01T10:04:00.000Z"),
        use("Write", {"file_path": "/Users/me/.claude/agents/reviewer.md"}, "2026-12-01T10:05:00.000Z"),
        use("Write", {"file_path": "/Users/me/Code/acme/src/index.ts"}, "2026-12-01T10:06:00.000Z"),
        '{"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Ski',
        "42",
        "",
        {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Skill", "input": {"skill": "inner"}}]}},
    ],
    "projects/-Users-me-Code-acme/22222222-bbbb.jsonl": [
        use("Skill", {"skill": "alpha"}, "2026-12-15T04:08:28.637Z"),
        use("Skill", {"skill": "alpha"}, "2026-12-14T04:08:28.637Z"),
        use("Skill", {"skill": "it's quoted"}, "2026-12-15T05:00:00.000Z"),
    ],
    "projects/-Users-me-Code-other/tagging.jsonl": [
        said(TAG_SIGNATURE + "\n\nReturn ONLY a JSON object"),
        {"type": "assistant", "message": {"content": [{"type": "text", "text": "{}"}]}},
    ],
    "projects/-Users-me-Code-other/mentions-it.jsonl": [
        said([{"type": "text", "text": "  " + TAG_SIGNATURE}, {"type": "tool_result", "content": "x"}]),
        use("Skill", {"skill": "shelved-declared"}, "2026-11-30T00:00:00.000Z"),
    ],
}

# What the model said for each capability name; a name not listed got no answer.
REPLIES = {
    "alpha": 'Sure!\n{"purpose_line": " Deploys a site with SST. ", "when_to_use": "When shipping the café site.", "tags": ["deploy", " aws ", "", "sst"]}\nHope that helps.',
    "top-skill": '{"purpose_line": "", "when_to_use": "Before building.", "tags": ["ideas"], "extra": {"nested": "}"}}',
    "code-reviewer": '{"purpose_line": "Reviews code for security.", "when_to_use": "On review.", "tags": "security"}',
    "shelved-declared": '{"purpose_line": "Optimizes Unity builds.", "when_to_use": "When a Unity game build is slow.", "tags": ["unity", "performance"]}',
    "it's quoted": '{"purpose_line": "Reviews Rust performance.", "when_to_use": "On Rust code review for performance.", "tags": ["rust", "performance", "review"]}',
}

QUERIES = [
    "deploy the site to aws",
    "optimize unity game performance",
    "review this code for security AND performance",
    "rust",
    "nothing-like-this-exists zzzz",
    "   ",
]

# Build the home.
for rel, text in FILES.items():
    path = os.path.join(HOME, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
for rel, data in BYTES.items():
    path = os.path.join(HOME, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(bytes.fromhex(data))
for rel, lines in TRANSCRIPTS.items():
    path = os.path.join(HOME, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        for line in lines:
            f.write((line if isinstance(line, str) else json.dumps(line)) + "\n")
    FILES[rel] = open(path, encoding="utf-8").read()
for link, target in LINKS:
    os.symlink(target.replace("<home>", HOME), os.path.join(HOME, link))
# `vault.is_initialized` only asks that `.git` exists; a linked worktree's is a file.
with open(os.path.join(HOME, "vault", ".git"), "w") as f:
    f.write("gitdir: elsewhere\n")

from tare import db, edges, lookup, memory, mine, scan, tag  # noqa: E402


class FrozenDateTime(_dt.datetime):
    @classmethod
    def now(cls, tz=None):
        return NOW if tz else NOW.replace(tzinfo=None)


memory.datetime = FrozenDateTime
memory.Path = types.SimpleNamespace(cwd=lambda: CWD)

conn = db.connect()


def rows(sql):
    return [list(r) for r in conn.execute(sql)]


TABLES = ["nodes", "edges", "usage", "events", "tag_cache", "nodes_fts"]
schema = {
    "columns": {t: rows(f"PRAGMA table_info({t})") for t in TABLES},
    "objects": rows(
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'nodes_fts_%' ORDER BY name"
    ),
    "shadow": [r[0] for r in rows("SELECT name FROM sqlite_master WHERE name LIKE 'nodes_fts_%' ORDER BY name")],
}

scanned = {
    "vaulted": scan.scan_vaulted(conn),
    "user": scan.scan_user_skills(conn),
    "agents": scan.scan_agents(conn),
    "plugin": scan.scan_plugin_skills(conn),
}
mined = mine.mine(conn)


def ask(name, description):
    reply = REPLIES.get(name)
    data = tag._extract_json(reply) if reply is not None else None
    return tag._normalise(data, name) if data is not None else None


tagged = tag.tag_all(conn, ask=ask)
# The port reads a capability's file as UTF-8 with replacement; the Python reads it strictly
# and stops the whole build on `skills/badbytes`. It also builds two of the five edge types.
edges._read_source = lambda path: (
    open(path, encoding="utf-8", errors="replace").read() if path and os.path.isfile(path) else ""
)
edges.build(conn)
conn.execute("DELETE FROM edges WHERE type NOT IN ('provided-by', 'routes-to')")
conn.commit()
indexed = lookup.reindex(conn)

lookups = []
for query in QUERIES:
    results = lookup.lookup(conn, query)
    memory.record_lookup(conn, query, results)
    lookups.append(
        {
            "query": query,
            "results": [
                {
                    "id": r.id,
                    "name": r.name,
                    "kind": r.kind,
                    "state": r.state,
                    "purposeLine": r.purpose_line,
                    "whenToUse": r.when_to_use,
                    "invocations": r.invocations,
                    "score": r.score,
                    "chains": r.chains,
                }
                for r in results
            ],
        }
    )


def table(sql):
    cursor = conn.execute(sql)
    names = [c[0] for c in cursor.description]
    return [dict(zip(names, r)) for r in cursor]


expected = {
    "schema": schema,
    "scanned": scanned,
    "mined": {
        "transcripts": mined.transcripts,
        "invocations": mined.invocations,
        "unmatched": mined.unmatched,
        "unmatchedNames": list(mined.unmatched_names),
        "malformed": mined.malformed,
        "unreadable": mined.unreadable,
        "excluded": mined.excluded,
    },
    "tagged": {"tagged": tagged.tagged, "cached": tagged.cached, "failed": tagged.failed},
    "indexed": indexed,
    "nodes": table("SELECT * FROM nodes ORDER BY rowid"),
    "usage": table("SELECT * FROM usage ORDER BY node_id"),
    "events": table("SELECT ts, kind, node_id, payload FROM events ORDER BY id"),
    "tagCache": table("SELECT * FROM tag_cache ORDER BY content_hash"),
    "edges": table("SELECT * FROM edges ORDER BY type, src, dst"),
    "lookups": lookups,
}

golden = {
    "home": {"files": FILES, "bytes": BYTES, "links": LINKS},
    "replies": REPLIES,
    # Text a model reads or mining matches on, as the Python holds it.
    "tagPrompt": tag.PROMPT_TEMPLATE.format(name="alpha", description="Deploys {things}.\nTwice."),
    "ownPromptSignatures": list(mine.OWN_PROMPT_SIGNATURES),
    "nowMs": int(NOW.timestamp() * 1000),
    "cwd": CWD,
    "expected": json.loads(json.dumps(expected).replace(json.dumps(HOME)[1:-1], "<home>")),
}
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(golden, f, indent=2, ensure_ascii=False)
    f.write("\n")

conn.close()
shutil.rmtree(HOME)
