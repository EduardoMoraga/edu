---
id: "K-code-review-expectations"
tier: "canonical"
kind: "preference"
title: "Code Review Expectations"
status: "accepted"
band: "verified"
created: "2026-02-15T10:00:00.000Z"
tags: ["preference", "code-review", "pr"]
links: ["K-engineering-writing-style"]
---

Code reviews optimize for defect discovery and shared ownership rather than stylistic nitpicking.

- Keep pull requests under 400 net lines of logic; stack larger features into reviewable slices.
- Reviewers check concurrency safety, error handling, tenant isolation, and rollback paths first.
- Automated linters handle formatting; humans should not spend comments on whitespace.
- First response SLA is 24 business hours.
