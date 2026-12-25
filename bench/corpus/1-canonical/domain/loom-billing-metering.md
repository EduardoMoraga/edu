---
id: "K-loom-billing-metering"
tier: "canonical"
kind: "domain"
title: "Loom Billing Metering"
status: "accepted"
band: "verified"
created: "2026-01-22T10:00:00.000Z"
tags: ["loom", "billing", "stripe", "metering"]
links: ["D-stripe-idempotency-keys-per-billing-day", "L-postmortem-2026-08-loom-timezone-invoice-drift", "K-mateo-ruiz-product-lead"]
---

Loom converts raw ingestion volume and active metric series into billable Ingestion Units (IUs) and synchronizes daily usage records with Stripe.

## Metering Pipeline
1. Every hour, a batch job queries Beacon Kafka consumer offsets and Harbor rollup summaries to compute per-tenant byte and series counts.
2. Daily aggregates close strictly at 00:00 UTC with a 2-hour late-arrival grace window.
3. Finalized daily snapshots are persisted in Postgres and pushed to Stripe's usage API using deterministic idempotency keys.
4. Reconciliation jobs compare Stripe invoice previews against internal ledger totals before monthly close.
