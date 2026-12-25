---
id: "L-postmortem-2026-09-cinder-alert-fatigue"
tier: "transitive"
kind: "lesson"
title: "Postmortem 2026-09: Cinder alert fatigue during brief packet loss"
status: "proven"
band: "verified"
created: "2026-09-17T16:00:00.000Z"
tags: ["lesson", "postmortem", "cinder", "alerting", "hysteresis"]
links: ["K-cinder-alerting-pipeline", "2026-11-18-cinder-oncall-retrospective-f6a7b8c9"]
---

A 90-second upstream ISP packet-loss blip triggered 47 separate PagerDuty pages in under 4 minutes, masking a genuine disk-full warning on a staging broker.

## Root Cause
Default Cinder alert templates evaluated 1-minute windows with zero persistence or hysteresis, firing immediately on a single noisy data point and auto-resolving 60 seconds later.

## Durable Lesson
- Require **3 consecutive breaching intervals** (hysteresis) before transitioning an alert from `PENDING` to `FIRING`, and apply a 5-minute resolution hold.
- Group related alerts by service and root dependency so on-call receives one actionable incident instead of a page storm.
