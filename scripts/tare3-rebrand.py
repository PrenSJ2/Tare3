#!/usr/bin/env python3
"""Rename the product T3 Code to Tare3 in user-visible copy, keeping translations.

Re-run after merging upstream T3 Code: it is idempotent. It rewrites string content (never
comment lines) in the app sources, regenerates the GT catalogs, and carries every locale's
translation of an old message over to its renamed key.

    uv run python scripts/tare3-rebrand.py            # rewrite sources and catalogs
    uv run python scripts/tare3-rebrand.py --check    # exit 1 if anything is left to rename

Left alone on purpose: model-facing text (MCP tools, provider prompts, agent notes), which
needs the evals in evals/README.md before it changes; factual names of T3's own services
(T3 Connect, T3 Chat, the T3 team); internal identifiers, package scopes and protocol names.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SOURCE_ROOTS = [
    "apps/web/src",
    "apps/web/index.html",
    "apps/web/public/manifest.webmanifest",
    "apps/web/vite.config.ts",
    "apps/mobile/src",
    "apps/mobile/modules",
    "apps/mobile/plugins",
    "apps/mobile/app.config.ts",
    "apps/mobile/app.config.test.ts",
    # Shares apps/mobile's catalogs. Its project file (bundle id, team, app group) is not scanned.
    "apps/mobile-nitro/src",
    "apps/mobile-nitro/Modules",
    "apps/mobile-nitro/ios",
    "apps/mobile-nitro/android/app/src/main",
    "apps/desktop/src",
    "apps/desktop/scripts",
    "apps/desktop/gnome-extension",
    "apps/server/src",
    "packages/client-runtime/src",
    "packages/shared/src",
    "packages/contracts/src",
    # Provider packages: only USER_FACING_PHRASES (they are EXCLUDED below).
    *sorted(path.relative_to(ROOT).as_posix() + "/src" for path in (ROOT / "packages").glob("provider-*")),
]
EXCLUDED = [
    "apps/server/src/mcp/",
    "apps/server/src/provider/",
    "apps/server/src/textGeneration/",
    "apps/server/src/orchestration-v2/RestartBackgroundNote",
    "apps/server/src/orchestration-v2/pullRequestWatch",
    "packages/contracts/src/orchestrationV2",
    "apps/server/src/orchestration-v2/Adapters/",
    "apps/server/src/orchestration-v2/ProviderAdapterRegistry",
    "apps/server/src/triage/",
    "apps/server/src/speech/",
    "apps/server/src/peer/handoff/",
    "packages/provider-",
    "packages/shared/src/speech",
    "packages/shared/src/paletteSearch",
    # Providers title MCP calls "T3 Code <tool>"; the test feeds that server name in.
    "packages/shared/src/t3McpToolPresentation.test",
    "packages/client-runtime/src/authorization/remote.test",
    # A copyright notice names its holders as they are.
    "apps/mobile-nitro/src/features/settings/licenses.ts",
    "apps/mobile-nitro/src/features/wrapped/",
    "/i18n/translations/",
    "/node_modules/",
]
EXTENSIONS = {".ts", ".tsx", ".mjs", ".cjs", ".js", ".kt", ".swift", ".html", ".webmanifest", ".json", ".plist", ".xml"}
CATALOG_APPS = ["apps/web", "apps/mobile", "apps/desktop"]

BRAND_NOUNS = (
    r"threads?|tools|home|homes|server|servers|Server|environment|environments|install|app|desktop app"
    r"|desktop|process|system footprint|operations|worktree|backend|project file"
)
# Tool-sentence keys join labels with a literal "\n", which hides the word boundary before "T3".
BEFORE_T3 = r"(?:\b|(?<=\\n))"
RULES = [
    # "based on the T3 Code source code" is the attribution TRADEMARK.md requires; keep it.
    (re.compile(r"T3 Code(?! source code)"), "Tare3"),
    (re.compile(rf"{BEFORE_T3}T3 ({BRAND_NOUNS})\b"), r"Tare3 \1"),
    # The app as the subject of a sentence: "T3 could not ...", "T3 is installing ...".
    (re.compile(r"\bT3 (?=(?:could|can|cannot|is installing|stops|requests)\b)"), "Tare3 "),
    # The app as an object: "Open T3", "Restart T3 to ...", "more in T3". T3's own services stay.
    (
        re.compile(r"\b(Open|Start|Restart|Run|run|in) T3\b(?! (?:Connect|Chat|team|account|Account|Tools))"),
        r"\1 Tare3",
    ),
]
# User-facing copy inside the folders EXCLUDED above (provider statuses and errors, sign-in
# pages, handoff refusals): only these exact phrases change there, so model-facing text is untouched.
USER_FACING_PHRASES = [
    "this T3 Code release",
    "in T3 Code settings",
    "Return to T3 Code",
    "Returning to T3 Code",
    "· T3 Code</title>",
    "<title>T3 Code</title>",
    "which T3 Code cannot show",
    "sessions run from T3 Code",
    "T3 Code couldn't",
    "T3 Code can't",
    "T3 Code cannot",
    "T3 Code could not",
    "T3 Code did not",
    "T3 Code still detects",
    "editors, not T3 Code.",
    "machine running T3 Code",
    "installation in T3 Code",
    "sign-in in T3 Code",
    "installed in T3 Code",
    "Update T3 Code on the other machine",
    "T3 could not confirm",
    "Restart T3 and retry",
    "a T3 thread for the ACP session",
    "the imported T3 thread",
    "label: `T3 Code (",
    "T3 Code will detect",
    "T3 Code runs ",
    "to run in T3 Code.",
    "on this T3 server host",
    "rollback in T3 Code.",
    "native forks in T3 Code.",
    "is not supported by T3 Code.",
    "instead of T3's managed prefix",
    # Not excluded, but too narrow for a general rule ("T3 tool" is model-facing elsewhere).
    "a T3 tool that failed",
    '{ app: "T3" }',
    "Name=T3%20Code&",
    "name=T3%20Code&",
    '"shrink-0 text-3xs text-muted-foreground">T3</span>',
]
PHRASE_RULES = [
    (phrase, re.sub(r"T3(?: Code|%20Code)?(?! source code)", "Tare3", phrase))
    for phrase in USER_FACING_PHRASES
]
COMMENT_LINE = re.compile(r"^\s*(//|/\*|\*|\{/\*|<!--)")


def rename_phrases(text: str) -> str:
    for phrase, replacement in PHRASE_RULES:
        text = text.replace(phrase, replacement)
    return text


def rename(text: str) -> str:
    text = rename_phrases(text)
    for pattern, replacement in RULES:
        text = pattern.sub(replacement, text)
    return text


def rename_tree(value):
    if isinstance(value, str):
        return rename(value)
    if isinstance(value, list):
        return [rename_tree(item) for item in value]
    if isinstance(value, dict):
        return {key: rename_tree(item) for key, item in value.items()}
    return value


NEVER = ["/i18n/translations/", "/node_modules/"]


def source_files():
    """Yield (file, excluded): excluded files only get the USER_FACING_PHRASES."""
    for root in SOURCE_ROOTS:
        path = ROOT / root
        candidates = [path] if path.is_file() else sorted(path.rglob("*")) if path.exists() else []
        for file in candidates:
            relative = file.relative_to(ROOT).as_posix()
            if not file.is_file() or file.suffix not in EXTENSIONS:
                continue
            if any(part in f"/{relative}" for part in NEVER):
                continue
            yield file, any(part in f"/{relative}" for part in EXCLUDED)


def rewrite_sources(check: bool) -> list[str]:
    changed = []
    for file, excluded in source_files():
        original = file.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        rewrite = rename_phrases if excluded else rename
        updated = "".join(line if COMMENT_LINE.match(line) else rewrite(line) for line in lines)
        if updated != original:
            changed.append(file.relative_to(ROOT).as_posix())
            if not check:
                file.write_text(updated, encoding="utf-8")
    return changed


def catalog_dir(app: str) -> Path:
    return ROOT / app / "src/i18n/translations"


def load_catalogs(app: str) -> dict[str, dict]:
    return {
        file.stem: json.loads(file.read_text(encoding="utf-8"))
        for file in sorted(catalog_dir(app).glob("*.json"))
    }


def regenerate(app: str) -> None:
    vp = ROOT / "node_modules/.bin/vp"
    subprocess.run([str(vp), "run", "i18n:generate"], cwd=ROOT / app, check=True)


def carry_translations(app: str, before: dict[str, dict]) -> int:
    """Give each renamed message the old message's translations, renamed the same way."""
    after = load_catalogs(app)
    old_english, new_english = before["en"], after["en"]
    by_renamed_english: dict[str, list[str]] = {}
    for key, message in old_english.items():
        by_renamed_english.setdefault(json.dumps(rename_tree(message), sort_keys=True), []).append(key)
    carried = 0
    for key, message in new_english.items():
        if key in old_english:
            continue
        old_keys = by_renamed_english.get(json.dumps(message, sort_keys=True))
        if not old_keys:
            continue
        old_key = old_keys.pop(0) if len(old_keys) > 1 else old_keys[0]
        if old_key == key:
            continue
        for locale, catalog in after.items():
            if locale == "en" or old_key not in before.get(locale, {}):
                continue
            catalog[key] = rename_tree(before[locale][old_key])
        carried += 1
    for locale, catalog in after.items():
        if locale == "en":
            continue
        path = catalog_dir(app) / f"{locale}.json"
        path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return carried


def main() -> int:
    check = "--check" in sys.argv
    changed = rewrite_sources(check)
    if check:
        for file in changed:
            print(f"needs rename: {file}")
        return 1 if changed else 0
    print(f"renamed copy in {len(changed)} files")
    if changed:
        for app in CATALOG_APPS:
            before = load_catalogs(app)
            regenerate(app)
            print(f"{app}: carried {carry_translations(app, before)} translations")
        catalogs = [str(catalog_dir(app)) for app in CATALOG_APPS]
        subprocess.run([str(ROOT / "node_modules/.bin/vp"), "fmt", *catalogs], cwd=ROOT, check=True)
    return 0


if __name__ == "__main__":
    os.chdir(ROOT)
    sys.exit(main())
