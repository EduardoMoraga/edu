---
id: "D-use-redis-streams-instead-of-kafka"
tier: "transitive"
kind: "decision"
title: "Use Redis Streams instead of Kafka for Beacon buffer (reverted)"
status: "reverted"
band: "verified"
created: "2025-11-10T10:00:00.000Z"
tags: ["decision", "beacon", "redis", "reverted"]
links: ["K-beacon-ingestion-architecture", "D-kafka-zstd-compression-for-beacon"]
---

Short-lived 2025 experiment attempting to replace Apache Kafka with Redis Streams to simplify Beacon ingestion operations.

**Reverted in January 2026:** During a 4-hour downstream ClickHouse maintenance window, in-memory Redis Streams hit RAM ceilings and dropped spans. We reverted to disk-backed Kafka with 72-hour replay retention.
