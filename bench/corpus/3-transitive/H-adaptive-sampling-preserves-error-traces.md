---
id: "H-adaptive-sampling-preserves-error-traces"
tier: "transitive"
kind: "hypothesis"
title: "Tail-based adaptive sampling could halve Harbor trace storage"
status: "open"
band: "hypothesis"
created: "2026-11-15T10:00:00.000Z"
tags: ["hypothesis", "sampling", "traces", "harbor"]
links: ["K-beacon-ingestion-architecture", "K-harbor-query-engine"]
---

Retaining 100% of healthy HTTP 200 traces dominates Harbor NVMe disk usage while engineers inspect error and slow-tail traces 95% of the time.

## Hypothesis
Tail-based sampling in Beacon (keep 100% of 5xx errors and >1s slow traces, sample 5% of fast 2xx traces) may cut trace storage costs in half without degrading incident triage. Requires validating memory overhead of trace-ID buffering before committing.
