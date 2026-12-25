---
id: "K-secrets-and-key-management"
tier: "canonical"
kind: "standard"
title: "Secrets and Key Management Standard"
status: "accepted"
band: "verified"
created: "2026-02-08T10:00:00.000Z"
tags: ["secrets", "vault", "security", "rotation"]
links: ["K-kestrel-auth-gateway", "K-priya-nair-security-lead"]
---

No static database passwords, cloud API tokens, or TLS private keys may be committed to Git or stored in CI environment variables permanently.

## Vault Dynamic Credentials
- Production workloads authenticate to HashiCorp Vault via Kubernetes OIDC service accounts and request dynamic, short-lived Postgres and AWS STS credentials (TTL 1 hour).
- External third-party secrets (Stripe, PagerDuty) are stored in Vault KV v2 and rotated quarterly.
- Pre-commit hooks and CI secret scanning block pushes matching high-entropy key patterns.
