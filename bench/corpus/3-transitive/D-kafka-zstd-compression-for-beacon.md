---
id: "D-kafka-zstd-compression-for-beacon"
tier: "transitive"
kind: "decision"
title: "Enable Zstd level 3 compression on Beacon Kafka topics"
status: "active"
band: "verified"
created: "2026-05-05T15:30:00.000Z"
tags: ["decision", "beacon", "kafka", "zstd", "cost"]
links: ["K-beacon-ingestion-architecture", "K-hannah-sato-staff-engineer"]
---

Switched Beacon's Kafka producer and broker topic compression from `snappy` to **`zstd` (level 3)** across all telemetry partitions.

## Measured Impact
- Cross-AZ replication egress dropped by 38%, saving roughly $4,100/month at current ingestion volume.
- Collector CPU utilization rose by only 4.2% at p95 because OTLP protobuf batches compress well at level 3.
- Broker disk retention headroom increased by 1.6x without adding EBS capacity.
