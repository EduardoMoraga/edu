---
id: "L-canary-metrics-need-tenant-stratification"
tier: "transitive"
kind: "lesson"
title: "Global canary p95 masks regressions on large enterprise tenants"
status: "candidate"
band: "inferred"
created: "2026-10-25T13:00:00.000Z"
tags: ["lesson", "canary", "release", "latency"]
links: ["K-release-and-rollback-policy"]
---

A Harbor query-planner release passed its 25% canary because aggregate p95 latency moved only +6 ms. After 100% rollout, three enterprise tenants with wide 30-day dashboards saw a 4x slowdown.

## Takeaway
Stratify canary rollback gates by tenant tier (enterprise vs self-serve) so high-volume small queries never drown out heavy enterprise workloads.
