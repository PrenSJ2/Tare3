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
    "apps/desktop/src",
    "apps/desktop/scripts",
    "apps/server/src",
    "packages/client-runtime/src",
    "packages/shared/src",
    "packages/contracts/src",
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
    "packages/shared/src/speech",
    "packages/shared/src/paletteSearch",
    # Providers title MCP calls "T3 Code <tool>"; the test feeds that server name in.
    "packages/shared/src/t3McpToolPresentation.test",
    "packages/client-runtime/src/authorization/remote.test",
    "/i18n/translations/",
    "/node_modules/",
]
EXTENSIONS = {".ts", ".tsx", ".mjs", ".cjs", ".js", ".kt", ".swift", ".html", ".webmanifest", ".json", ".plist", ".xml"}
CATALOG_APPS = ["apps/web", "apps/mobile", "apps/desktop"]

BRAND_NOUNS = r"threads?|tools|home|homes|server|servers|environment|environments|install|app|desktop app|process"
RULES = [
    # "based on the T3 Code source code" is the attribution TRADEMARK.md requires; keep it.
    (re.compile(r"T3 Code(?! source code)"), "Tare3"),
    (re.compile(rf"\bT3 ({BRAND_NOUNS})\b"), r"Tare3 \1"),
]
COMMENT_LINE = re.compile(r"^\s*(//|/\*|\*|\{/\*|<!--)")


def rename(text: str) -> str:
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


def source_files():
    for root in SOURCE_ROOTS:
        path = ROOT / root
        candidates = [path] if path.is_file() else sorted(path.rglob("*")) if path.exists() else []
        for file in candidates:
            relative = file.relative_to(ROOT).as_posix()
            if not file.is_file() or file.suffix not in EXTENSIONS:
                continue
            if any(part in f"/{relative}" for part in EXCLUDED):
                continue
            yield file


def rewrite_sources(check: bool) -> list[str]:
    changed = []
    for file in source_files():
        original = file.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        updated = "".join(line if COMMENT_LINE.match(line) else rename(line) for line in lines)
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
