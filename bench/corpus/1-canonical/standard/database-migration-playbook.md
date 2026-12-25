---
id: "K-database-migration-playbook"
tier: "canonical"
kind: "standard"
title: "Database Migration Playbook"
status: "accepted"
band: "verified"
created: "2026-02-03T10:00:00.000Z"
tags: ["database", "migrations", "postgres", "clickhouse"]
links: ["L-clickhouse-mutations-stall-background-merges"]
---

All PostgreSQL and ClickHouse schema changes must preserve zero-downtime compatibility with the currently running application release.

## Expand-and-Contract Sequence
1. **Expand:** Add nullable columns, new tables, or concurrent indexes (`CREATE INDEX CONCURRENTLY`) with `lock_timeout = '3s'` and `statement_timeout = '30s'`.
2. **Backfill:** Populate new columns in throttled batches (max 5,000 rows per transaction).
3. **Switch:** Deploy application code reading and writing the new structure.
4. **Contract:** Drop old columns only after the previous release is no longer eligible for rollback.
