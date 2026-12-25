---
id: "K-release-and-rollback-policy"
tier: "canonical"
kind: "standard"
title: "Release and Rollback Policy"
status: "accepted"
band: "verified"
created: "2026-02-05T10:00:00.000Z"
tags: ["release", "canary", "rollback", "deploy"]
links: ["L-canary-metrics-need-tenant-stratification"]
---

Production services deploy via progressive canary stages: **5% (15 min) -> 25% (30 min) -> 100%**.

## Automated Rollback Triggers
- HTTP 5xx error rate increases by more than 0.25 percentage points over baseline.
- p95 latency regresses by more than 20% overall OR on any top-tier enterprise tenant cohort.
- Memory utilization exceeds 85% sustained for 5 minutes.

Rollback must complete within 5 minutes via immutable container digest revert; forward-fixes are forbidden during active SEV-1 degradation.
