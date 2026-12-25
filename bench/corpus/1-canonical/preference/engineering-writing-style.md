---
id: "K-engineering-writing-style"
tier: "canonical"
kind: "preference"
title: "Engineering RFC and Writing Style"
status: "accepted"
band: "verified"
created: "2026-02-14T10:00:00.000Z"
tags: ["preference", "rfc", "docs"]
links: ["K-code-review-expectations"]
---

Engineering RFCs and architecture proposals at Northwind Telemetry follow a concise, decision-oriented format:

- Keep proposals under two pages; move benchmark dumps and raw SQL plans into appendices.
- State the problem, explicit non-goals, and concrete failure modes before describing the chosen implementation.
- Compare at least two realistic alternatives with quantified cost, latency, and operational complexity tradeoffs.
- Clearly distinguish measured benchmarks from unverified hypotheses.
