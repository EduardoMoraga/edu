---
id: "K-api-versioning-and-deprecation"
tier: "canonical"
kind: "standard"
title: "API Versioning and Deprecation Policy"
status: "accepted"
band: "verified"
created: "2026-02-01T10:00:00.000Z"
tags: ["api", "versioning", "deprecation", "standard"]
links: ["C-migrate-legacy-v1-ingest-customers", "K-drift-schema-registry"]
---

External HTTP endpoints carry an explicit major version prefix (`/v1`, `/v2`). Additive JSON or protobuf fields are non-breaking; removing fields, tightening validation, or changing response semantics requires a new major version.

## Sunset Rules
- Deprecated endpoints must emit RFC 8594 `Sunset` and `Deprecation` HTTP headers for at least **180 days** before removal.
- Product management notifies affected enterprise tenants at 180, 90, 30, and 7 days prior to retirement.
- Legacy `/v1/ingest` JSON ingestion is scheduled for full shutdown on 2027-02-15.
