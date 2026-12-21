---
name: production-sends-use-the-ses-set-nearbound-ses-production
type: finding
scope: project
tools: [ses]
projects: [nearbound]
confidence: observed
source: session sess-1
superseded_by: null
tags: []
accepted: 2026-12-21
review_by: 2027-03-21
evidence_sha: 62d7ca8d4c5adb1a
---

Production sends use the SES set nearbound-ses-production.

**Why it matters:** the sandbox set drops mail

**How to apply:** pass ConfigurationSetName

> Evidence: we send from nearbound-ses-production in prod
