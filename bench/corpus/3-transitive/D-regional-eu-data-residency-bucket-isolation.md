---
id: "D-regional-eu-data-residency-bucket-isolation"
tier: "transitive"
kind: "decision"
title: "Isolate EU customer telemetry in eu-central-1 buckets and shards"
status: "active"
band: "verified"
created: "2026-07-02T09:30:00.000Z"
tags: ["decision", "gdpr", "eu", "residency", "compliance"]
links: ["K-priya-nair-security-lead", "2026-11-11-eu-gdpr-readiness-checkpoint-e5f6a7b8"]
---

All tenants flagged `region: eu` route exclusively to our **Frankfurt (`eu-central-1`)** Beacon collectors, Kafka brokers, ClickHouse Harbor shards, and S3 cold-archive buckets.

## Enforcement
- Cross-region S3 replication is explicitly disabled on EU buckets.
- Kestrel JWT claims carry the tenant's home region; US Harbor clusters reject EU tokens at the gateway.
- Meets customer GDPR data-residency commitments for European deployments.
