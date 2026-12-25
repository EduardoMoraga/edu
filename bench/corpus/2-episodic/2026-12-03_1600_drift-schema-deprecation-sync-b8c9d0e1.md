---
id: "2026-12-03-drift-schema-deprecation-sync-b8c9d0e1"
tier: "episodic"
kind: "session"
title: "Drift Schema Deprecation Sync"
status: "closed"
band: "verified"
created: "2026-12-03T16:00:00.000Z"
tags: ["session", "drift", "schema", "deprecation"]
links: ["K-drift-schema-registry", "K-api-versioning-and-deprecation"]
---

Aligned SDK maintainers (Go, TypeScript, Python) on reserving deprecated v1 metric field numbers in Drift protobuf definitions ahead of the February 2027 `/v1/ingest` shutdown.

- Confirmed `buf breaking` CI gate passes across all three SDK repositories.
- No customer-visible breaking changes before the 180-day sunset window closes.
