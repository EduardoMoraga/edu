---
id: "K-beacon-ingestion-architecture"
tier: "canonical"
kind: "domain"
title: "Beacon Ingestion Architecture"
status: "accepted"
band: "verified"
created: "2026-01-15T10:00:00.000Z"
tags: ["beacon", "kafka", "ingestion", "architecture"]
links: ["D-kafka-zstd-compression-for-beacon", "D-adopt-opentelemetry-otlp-http-default", "K-hannah-sato-staff-engineer"]
---

Beacon is Northwind Telemetry's stateless edge ingestion tier. Customer SDKs transmit OpenTelemetry OTLP/HTTP protobuf batches to regional load balancers, which route to Go collector pods.

## Buffering and Partitioning
Validated payloads are written to an Apache Kafka cluster partitioned by `tenant_id` hash (64 partitions per regional cluster). Kafka decouples ingestion bursts from downstream analytical writes and retains raw envelopes for 72 hours for replay.

## Backpressure and Load Shedding
- Each tenant carries a soft token-bucket quota and a hard burst ceiling.
- When Kafka producer queue depth exceeds 80%, Beacon rejects excess non-priority spans with HTTP 429 and a `Retry-After` header with randomized jitter guidance.
- Cardinality guards inspect metric label sets at ingest and drop unbounded high-cardinality keys before serialization.
