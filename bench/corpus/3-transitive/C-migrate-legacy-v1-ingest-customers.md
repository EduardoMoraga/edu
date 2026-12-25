---
id: "C-migrate-legacy-v1-ingest-customers"
tier: "transitive"
kind: "commitment"
title: "Migrate remaining 12 enterprise tenants off legacy v1 JSON ingest"
status: "pending"
band: "verified"
due: "2027-02-01"
owner: "Hannah Sato"
created: "2026-11-14T09:00:00.000Z"
tags: ["commitment", "migration", "v1", "otlp", "enterprise"]
links: ["K-api-versioning-and-deprecation", "D-adopt-opentelemetry-otlp-http-default", "K-hannah-sato-staff-engineer"]
---

Twelve enterprise customers still send telemetry to the deprecated `/v1/ingest` JSON endpoint.

## Deliverable
Complete assisted migration of all 12 tenants to `/v2/otlp` (OTLP/HTTP protobuf) by **2027-02-01** so the legacy JSON ingestion cluster can be decommissioned cleanly on 2027-02-15 without violating our 180-day sunset policy.
