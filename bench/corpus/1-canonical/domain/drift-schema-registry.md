---
id: "K-drift-schema-registry"
tier: "canonical"
kind: "domain"
title: "Drift Schema Registry"
status: "accepted"
band: "verified"
created: "2026-01-28T10:00:00.000Z"
tags: ["drift", "protobuf", "schema"]
links: ["K-beacon-ingestion-architecture", "K-api-versioning-and-deprecation"]
---

Drift validates protobuf schemas shared across Beacon collectors, customer SDKs, and Harbor ingestion workers.

## Compatibility Rules
- Every pull request touching `.proto` files runs `buf breaking` against the previous release tag.
- Removing or renumbering an active field tag is blocked in CI; deprecated fields must remain reserved for at least two major SDK releases.
- Resource attribute names follow OpenTelemetry semantic conventions (dot-separated lowercase namespaces).
