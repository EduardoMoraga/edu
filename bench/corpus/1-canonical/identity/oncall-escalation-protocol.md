---
id: "K-oncall-escalation-protocol"
tier: "canonical"
kind: "identity"
title: "On-Call Escalation Protocol"
status: "accepted"
band: "verified"
created: "2026-01-12T09:00:00.000Z"
tags: ["oncall", "incidents", "sev"]
links: ["K-northwind-engineering-charter", "K-hannah-sato-staff-engineer"]
---

Primary on-call rotations run weekly (Tuesday 16:00 UTC handoff) across platform engineers. Secondary responders are paged automatically if an alert is unacknowledged for 10 minutes.

## Severity Levels
- **SEV-1:** Customer-facing telemetry ingestion loss, widespread query outage, or confirmed security breach. Incident Commander assigned within 10 minutes; status page updated every 30 minutes.
- **SEV-2:** Partial regional degradation, elevated error rates above 1%, or delayed alert evaluation beyond 5 minutes.
- **SEV-3:** Single-tenant issue or non-urgent pipeline backlog with automated recovery path.
- **SEV-4:** Minor operational defect handled during business hours.

Every SEV-1 and SEV-2 incident requires a blameless postmortem published within 3 business days, linked as a lesson note in the engineering brain.
