---
id: "2026-10-12-q4-capacity-planning-review-a1b2c3d4"
tier: "episodic"
kind: "session"
title: "Q4 Capacity Planning Review"
status: "closed"
band: "verified"
created: "2026-10-12T14:00:00.000Z"
tags: ["session", "capacity", "q4", "kafka", "clickhouse"]
links: ["K-beacon-ingestion-architecture", "K-harbor-query-engine"]
---

Reviewed Q4 traffic projections for Black Friday and holiday retail customers (expected 2.2x ingestion peak).

- Beacon Kafka brokers have 45% headroom after the Zstd level 3 rollout; no new broker nodes needed before January.
- Harbor NVMe disk utilization projected to reach 78% in US-East; approved adding 2 warm-tier nodes ahead of November.
- Action item: schedule a 250k events/sec Beacon backpressure load test in early November.
