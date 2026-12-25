---
id: "L-postmortem-2026-08-loom-timezone-invoice-drift"
tier: "transitive"
kind: "lesson"
title: "Postmortem 2026-08: Loom invoice drift from mixed local and UTC timestamps"
status: "proven"
band: "verified"
created: "2026-08-11T15:00:00.000Z"
tags: ["lesson", "postmortem", "loom", "billing", "timezone", "utc"]
links: ["K-loom-billing-metering", "D-stripe-idempotency-keys-per-billing-day"]
---

During July 2026 month-end close, 19 customer invoices differed from dashboard usage charts by up to 4.8%.

## Root Cause
Loom's daily rollup job truncated event timestamps using the Postgres session timezone (`America/Los_Angeles` on one worker image) while Stripe billing periods closed at **UTC midnight**. Daylight saving and offset shifts pushed late-evening usage into the next month's invoice.

## Durable Lesson
- Pin every database connection, container image, and metering aggregation window explicitly to `UTC`.
- Add an automated reconciliation assertion verifying `SUM(hourly_buckets_utc) == daily_invoice_total` before uploading to Stripe.
