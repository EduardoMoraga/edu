---
id: "L-clickhouse-mutations-stall-background-merges"
tier: "transitive"
kind: "lesson"
title: "Avoid synchronous ClickHouse ALTER TABLE DELETE mutations"
status: "proven"
band: "verified"
created: "2026-07-29T11:00:00.000Z"
tags: ["lesson", "clickhouse", "harbor", "ttl", "disk"]
links: ["K-harbor-query-engine", "2026-11-25-harbor-partition-ttl-migration-a7b8c9d0"]
---

Running `ALTER TABLE ... DELETE WHERE timestamp < ...` on Harbor's 12 TB span table rewrote hundreds of data parts, saturating NVMe disk I/O and stalling background merges for 3 hours.

## Durable Lesson
- Never purge expired telemetry rows using row-level ClickHouse mutations.
- Partition tables by day and expire old data using **table-level TTL** or `ALTER TABLE DROP PARTITION`, which unlinks whole directories in milliseconds without rewriting active parts.
