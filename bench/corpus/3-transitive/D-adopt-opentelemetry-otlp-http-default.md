---
id: "D-adopt-opentelemetry-otlp-http-default"
tier: "transitive"
kind: "decision"
title: "Standardize customer SDK ingestion on OTLP/HTTP protobuf"
status: "active"
band: "verified"
created: "2026-06-14T13:00:00.000Z"
tags: ["decision", "beacon", "otlp", "sdk"]
links: ["K-beacon-ingestion-architecture", "C-migrate-legacy-v1-ingest-customers"]
---

Northwind SDKs default to **OTLP/HTTP with protobuf encoding** (`/v2/otlp`) instead of gRPC-only transport.

## Rationale
- Roughly 30% of enterprise customers sit behind corporate egress proxies that strip HTTP/2 trailers or break long-lived gRPC streams.
- OTLP/HTTP protobuf keeps compact binary serialization while working cleanly through standard L7 load balancers and proxies.
