---
id: "K-northwind-engineering-charter"
tier: "canonical"
kind: "identity"
title: "Northwind Telemetry Engineering Charter"
status: "accepted"
band: "verified"
created: "2026-01-10T09:00:00.000Z"
tags: ["org", "slo", "charter"]
links: ["K-beacon-ingestion-architecture", "K-harbor-query-engine", "K-oncall-escalation-protocol"]
---

Northwind Telemetry operates a multi-tenant observability and usage-based billing platform for mid-market and enterprise engineering teams.

## Service Level Objectives
- **Ingestion availability:** 99.95% monthly uptime across regional [[K-beacon-ingestion-architecture|Beacon]] endpoints.
- **Query responsiveness:** p95 dashboard query latency below 250 ms in [[K-harbor-query-engine|Harbor]] for 24-hour windows.
- **Alert delivery:** 99.9% of triggered alerts dispatched within 30 seconds of threshold breach.

## Core Services
1. **Beacon** — high-throughput telemetry ingestion and backpressure protection.
2. **Harbor** — columnar analytical storage and rollup query engine.
3. **Cinder** — alert evaluation, hysteresis suppression, and notification routing.
4. **Loom** — daily usage metering and Stripe billing reconciliation.
5. **Kestrel** — edge authentication, Ed25519 JWT signing, and tenant RBAC.
6. **Drift** — telemetry schema registry and backward-compatibility enforcement.
