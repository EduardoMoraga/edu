---
id: "D-use-clickhouse-for-harbor-rollups"
tier: "transitive"
kind: "decision"
title: "Use ClickHouse MergeTree for Harbor 90-day rollups"
status: "active"
band: "verified"
created: "2026-03-10T14:00:00.000Z"
supersedes: "D-use-timescaledb-for-harbor-rollups"
tags: ["decision", "harbor", "clickhouse", "storage"]
links: ["K-harbor-query-engine", "D-use-timescaledb-for-harbor-rollups"]
---

We decided to migrate Harbor's analytical rollup storage from TimescaleDB to **ClickHouse** using `AggregatingMergeTree` and `ReplacingMergeTree` tables.

## Rationale
- Benchmarked 6.4x better compression ratio on high-volume span and metric rollups.
- p95 24-hour aggregation queries dropped from 1,420 ms to 185 ms on equivalent hardware.
- Partition-level TTL drops eliminate vacuum bloat that plagued Postgres-backed hypertables.

## Tradeoffs
- ClickHouse is not suited for frequent row-level updates; billing state remains in PostgreSQL.
- Supersedes [[D-use-timescaledb-for-harbor-rollups]].
