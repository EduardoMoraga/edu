---
id: "H-connection-pooling-reduces-kestrel-tail-latency"
tier: "transitive"
kind: "hypothesis"
title: "Short-lived Vault lease cache may halve Kestrel p99 auth latency"
status: "open"
band: "hypothesis"
created: "2026-12-01T10:00:00.000Z"
tags: ["hypothesis", "kestrel", "vault", "latency"]
links: ["K-kestrel-auth-gateway", "K-secrets-and-key-management"]
---

Kestrel p99 latency spikes to 140 ms whenever pods refresh signing metadata against HashiCorp Vault over fresh TLS connections.

## Hypothesis
Reusing persistent HTTP/2 connection pools plus a 60-second in-memory lease cache could cut Kestrel p99 latency below 70 ms. Needs security review from [[K-priya-nair-security-lead|Priya Nair]] to verify revocation bounds.
