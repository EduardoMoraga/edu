---
id: "L-postmortem-2026-04-beacon-retry-storm"
tier: "transitive"
kind: "lesson"
title: "Postmortem 2026-04: Beacon retry storm from synchronized SDK backoff"
status: "proven"
band: "verified"
created: "2026-04-21T17:00:00.000Z"
tags: ["lesson", "postmortem", "beacon", "retries", "jitter"]
links: ["K-beacon-ingestion-architecture"]
---

On 2026-04-18, a 40-second load-balancer health-check flap triggered a 14-minute SEV-1 ingestion outage.

## Root Cause
Customer SDKs retried failed batches using deterministic exponential backoff (1s, 2s, 4s) **without jitter**. Thousands of clients synchronized on the exact same retry timestamps, creating a thundering herd that overwhelmed Beacon collectors faster than they could recover.

## Durable Lesson
- Every SDK retry loop must apply **full jitter** (`random(0, min(cap, base * 2^attempt))`) and respect server `Retry-After` headers.
- Beacon now activates an adaptive circuit breaker when queue latency passes 500 ms so partial recovery does not collapse under synchronized retries.
