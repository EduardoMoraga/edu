---
id: "2026-11-04-beacon-backpressure-load-test-d4e5f6a7"
tier: "episodic"
kind: "session"
title: "Beacon Backpressure Load Test at 250k Events/Sec"
status: "closed"
band: "verified"
created: "2026-11-04T17:00:00.000Z"
tags: ["session", "load-test", "beacon", "backpressure"]
links: ["K-beacon-ingestion-architecture", "L-postmortem-2026-04-beacon-retry-storm"]
---

Executed a 45-minute synthetic load test pushing Beacon staging to 250,000 OTLP events/sec (2.5x normal peak).

- Token-bucket throttling returned HTTP 429 cleanly with randomized `Retry-After` values.
- Full-jitter SDK clients recovered within 18 seconds once synthetic load subsided, confirming no recurrence of the April retry storm.
