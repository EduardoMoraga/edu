---
id: "2026-11-25-harbor-partition-ttl-migration-a7b8c9d0"
tier: "episodic"
kind: "session"
title: "Harbor Partition TTL Migration Maintenance"
status: "closed"
band: "verified"
created: "2026-11-25T11:00:00.000Z"
tags: ["session", "harbor", "clickhouse", "ttl", "maintenance"]
links: ["L-clickhouse-mutations-stall-background-merges", "K-harbor-query-engine"]
---

Completed the transition of all Harbor span and rollup tables from ad-hoc cleanup scripts to declarative 90-day partition TTLs.

- Removed legacy cron jobs that issued row-level `ALTER TABLE DELETE` mutations.
- Verified overnight partition drops completed in under 400 ms per shard with zero impact on dashboard p95 latency.
