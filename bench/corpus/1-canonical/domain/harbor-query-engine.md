---
id: "K-harbor-query-engine"
tier: "canonical"
kind: "domain"
title: "Harbor Query Engine"
status: "accepted"
band: "verified"
created: "2026-01-18T10:00:00.000Z"
tags: ["harbor", "clickhouse", "analytics", "queries"]
links: ["D-use-clickhouse-for-harbor-rollups", "L-postmortem-2026-06-harbor-oom-high-cardinality", "L-clickhouse-mutations-stall-background-merges"]
---

Harbor serves interactive dashboards, trace search, and scheduled rollup queries over ingested telemetry.

## Storage Layout
- **Hot tier (0–14 days):** NVMe-backed ClickHouse ReplacingMergeTree and AggregatingMergeTree shards storing 1-minute and 5-minute rollups plus indexed spans.
- **Warm tier (15–90 days):** Compressed ClickHouse partitions backed by GP3 volumes with automated partition-level TTL expiration.
- **Cold archive (90+ days):** Object storage snapshots in S3 for compliance audits.

## Query Guardrails
All user-facing queries run through Harbor's query planner, which injects `tenant_id` predicates, caps scan memory at 2 GiB per query, enforces a 15-second timeout, and rejects full-table scans without time bounds.
