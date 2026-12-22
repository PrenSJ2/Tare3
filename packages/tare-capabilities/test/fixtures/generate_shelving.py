"""Build the shelving fixture for packages/tare-capabilities from the Python tare itself.

Usage: PYTHONDONTWRITEBYTECODE=1 python3 -I generate_shelving.py <python-src-dir> <shelving.json>
Then format the output (`vp fmt packages/tare-capabilities/test/fixtures/shelving.json`).

It holds a small `~/.claude` (`files`, `used`) and what the Python did with it: the edges it
inferred, the shelving plan, and the vault's manifest and commit subjects after each step of
shelve, activate and deactivate. The test replays the same steps on the port and compares.
"""
import json
import os
import subprocess
import sys
import tempfile

SRC, OUT = sys.argv[1], os.path.abspath(sys.argv[2])
sys.path.insert(0, SRC)

HOME = os.path.realpath(tempfile.mkdtemp(prefix="tare-shelving-"))
os.environ["TARE_HOME"] = HOME
os.environ["SWARM_HOME"] = HOME


def capability(name, description, body="Body.\n"):
    return f"---\nname: {name}\ndescription: {description}\n---\n\n{body}"


FILES = {
    "skills/cold-one/SKILL.md": capability("cold-one", "Handles the first case of the workflow."),
    "skills/cold-two/SKILL.md": capability("cold-two", "Handles the second case of the workflow."),
    "skills/café/SKILL.md": capability("cafe-menu", "Writes the café menu."),
    "skills/seed/SKILL.md": capability(
        "seed", "A capability that is actually used.", "Hands the hard part to sub-step.\n"
    ),
    "skills/sub-step/SKILL.md": capability(
        "sub-step", "Only ever run by seed.", "Then calls leaf-step, never leaf-stepper.\n"
    ),
    "skills/leaf-step/SKILL.md": capability("leaf-step", "The end of the chain."),
    "skills/tare/SKILL.md": capability("tare", "Finds shelved capabilities."),
    "agents/architect-review.md": capability("architect-reviewer", "Reviews architecture."),
    "plugins/cache/mkt/plug/1.0.0/skills/inner/SKILL.md": capability("inner", "A plugin skill."),
    "settings.json": json.dumps({"enabledPlugins": {"plug@mkt": True}}),
}
USED = [["skill:seed", 3, 1, "2026-08-01T00:00:00Z"]]

for relative, content in FILES.items():
    target = os.path.join(HOME, relative)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w", encoding="utf-8") as handle:
        handle.write(content)

from tare import activate, db, edges, scan, shelve  # noqa: E402

conn = db.connect()


def rescan():
    scan.scan_vaulted(conn)
    scan.scan_user_skills(conn)
    scan.scan_agents(conn)
    scan.scan_plugin_skills(conn)


def manifest():
    with open(os.path.join(HOME, "vault", "manifest.json"), encoding="utf-8") as handle:
        return handle.read()


def commits():
    out = subprocess.run(
        ["git", "-C", os.path.join(HOME, "vault"), "log", "--reverse", "--format=%s"],
        capture_output=True, text=True, check=True,
    )
    return out.stdout.splitlines()


def states():
    return {row["id"]: row["state"] for row in conn.execute("SELECT id, state FROM nodes ORDER BY id")}


rescan()
for row in USED:
    conn.execute("INSERT INTO usage (node_id, invocations, sessions, last_used) VALUES (?, ?, ?, ?)", row)
conn.commit()
edges.build(conn)

built = [
    [row["src"], row["dst"], row["type"], row["weight"], row["evidence"]]
    for row in conn.execute(
        "SELECT * FROM edges WHERE type IN ('provided-by', 'routes-to') ORDER BY type, src, dst"
    )
]
plan = shelve.shelve_user(conn)
applied = shelve.shelve_user(conn, dry_run=False)
rescan()
after_shelve = {"manifest": manifest(), "commits": commits(), "states": states()}

restored = activate.activate(conn, "cold-one")
restored_agent = activate.activate(conn, "architect-reviewer")
after_activate = {"manifest": manifest(), "commits": commits(), "states": states()}

unrestored = activate.deactivate(conn, "cold-one")
after_deactivate = {"manifest": manifest(), "commits": commits(), "states": states()}


def report(entry):
    return {
        "id": entry["id"],
        "kind": entry["kind"],
        "name": entry["name"],
        "estTokens": entry["est_tokens"],
        "eligible": entry["eligible"],
        "reason": entry["reason"],
        "protectedBy": entry["protected_by"],
        "status": entry["status"],
    }


with open(OUT, "w", encoding="utf-8") as handle:
    json.dump(
        {
            "files": FILES,
            "used": USED,
            "edges": built,
            "plan": [report(entry) for entry in plan],
            "applied": [report(entry) for entry in applied],
            "afterShelve": after_shelve,
            "restored": restored,
            "restoredAgent": restored_agent,
            "afterActivate": after_activate,
            "unrestored": unrestored,
            "afterDeactivate": after_deactivate,
        },
        handle,
        indent=2,
        ensure_ascii=False,
    )
    handle.write("\n")
