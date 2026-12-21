---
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
status: contested
status_note: the guard now checks 14 tools
---

A job that falls back to its cache and exits 0 reports success for as long as
the cache holds.

See also [[a-silent-wrong-answer-is-worse-than-an-error]]
