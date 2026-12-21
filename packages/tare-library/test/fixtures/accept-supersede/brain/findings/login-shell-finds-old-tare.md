---
name: login-shell-finds-old-tare
type: finding
scope: project
tools: [zsh, homebrew]
projects: [tare]
confidence: observed
source: session 7b5e769b-aa72-4704-a611-d786bd739125
superseded_by: login-shell-finds-old-tare-v2
tags: [path]
accepted: 2026-08-14
review_by: 2026-11-12
commit: 641da54
---

A login shell finds the old tare in Homebrew first; reinstall with uv tool and check `which -a tare`.

**Why it matters:** the new build looks broken when it is never run.

> Evidence: it’s still running the old version, which tare is that?
