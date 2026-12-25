---
id: "D-use-timescaledb-for-harbor-rollups"
tier: "transitive"
kind: "decision"
title: "Use TimescaleDB hypertables for Harbor rollups (superseded)"
status: "superseded"
band: "verified"
created: "2025-09-01T10:00:00.000Z"
superseded_by: "D-use-clickhouse-for-harbor-rollups"
tags: ["decision", "harbor", "timescaledb", "superseded"]
links: ["D-use-clickhouse-for-harbor-rollups"]
---

Initial prototype decision choosing TimescaleDB hypertables on PostgreSQL for Harbor metric rollups so the team could reuse existing SQL tooling.

**Superseded in March 2026** by [[D-use-clickhouse-for-harbor-rollups]] after compression ratios and p95 aggregation latency missed our 250 ms SLO above 40k events/sec.
