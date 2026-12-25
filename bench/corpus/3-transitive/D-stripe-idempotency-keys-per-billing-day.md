---
id: "D-stripe-idempotency-keys-per-billing-day"
tier: "transitive"
kind: "decision"
title: "Use deterministic daily Stripe idempotency keys in Loom"
status: "active"
band: "verified"
created: "2026-05-18T16:00:00.000Z"
tags: ["decision", "loom", "stripe", "idempotency", "billing"]
links: ["K-loom-billing-metering"]
---

Every Loom usage upload to Stripe must carry a deterministic `Idempotency-Key` formatted as `loom:<tenant_id>:<YYYY-MM-DD>:<metric_name>:v1`.

## Rationale
- Transient HTTP 502/504 errors from Stripe previously caused retry workers to submit duplicate usage increments, double-billing two enterprise accounts during an April retry.
- Deterministic keys guarantee retries are safe and auditable within Stripe's 24-hour idempotency window, backed by a unique constraint in Loom's local Postgres `stripe_uploads` table.
