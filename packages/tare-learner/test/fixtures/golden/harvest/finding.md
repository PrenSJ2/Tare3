---
name: a-default-set-before-a-fetch-resolves-flickers
type: finding
scope: universal
tools: []
projects: [proj]
confidence: verified
source: proj@@SHA@ fix(ui): kill the reload flicker that every reload showed before the o
superseded_by: null
tags: [ui, startup]
---

A default set before an async fetch resolves flickers on every reload.

**Why it matters:** The fetch resolves after mount, so the first paint uses the default.

**How to apply:** Wait for the overview before choosing a tab.
