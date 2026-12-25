---
id: "K-cinder-alerting-pipeline"
tier: "canonical"
kind: "domain"
title: "Cinder Alerting Pipeline"
status: "accepted"
band: "verified"
created: "2026-01-20T10:00:00.000Z"
tags: ["cinder", "alerting", "monitoring"]
links: ["L-postmortem-2026-09-cinder-alert-fatigue", "K-harbor-query-engine"]
---

Cinder evaluates customer-defined SLO burn-rate and threshold rules on a 60-second scheduler loop against Harbor rollups.

## Evaluation and Hysteresis
- Rules evaluate sliding windows (5m, 15m, 1h) and store finite-state transitions (`OK -> PENDING -> FIRING -> RESOLVED`) in PostgreSQL.
- To prevent flapping during brief packet loss, alerts must stay in `PENDING` for at least 3 consecutive evaluation cycles unless marked as synthetic heartbeat checks.
- Deduplication keys group notifications by `rule_id:tenant_id:service` before dispatching to PagerDuty, Slack, or customer webhooks.
