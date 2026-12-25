---
id: "L-postmortem-2026-06-harbor-oom-high-cardinality"
tier: "transitive"
kind: "lesson"
title: "Postmortem 2026-06: Harbor ClickHouse OOM from unbounded request_id label"
status: "proven"
band: "verified"
created: "2026-06-23T18:00:00.000Z"
tags: ["lesson", "postmortem", "harbor", "oom", "cardinality"]
links: ["K-harbor-query-engine", "K-beacon-ingestion-architecture"]
---

On 2026-06-20, two Harbor ClickHouse nodes crashed with out-of-memory kills during peak dashboard traffic.

## Root Cause
A customer misconfigured their OpenTelemetry exporter to attach unique `request_id` UUIDs as a metric label. Over 18 million distinct series entered the rollup table in 2 hours, causing `GROUP BY` hash tables to exhaust node RAM.

## Durable Lesson
- Never rely solely on query-time memory limits to defend against cardinality explosions.
- Beacon enforces a per-metric distinct-value cap (10,000 unique label values per hour) and routes overflow values into an `__overflow__` bucket with a tenant warning.
