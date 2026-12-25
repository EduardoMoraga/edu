---
id: "D-hs256-shared-secret-tokens"
tier: "transitive"
kind: "decision"
title: "Use HS256 shared secrets for Kestrel JWTs (superseded)"
status: "superseded"
band: "verified"
created: "2025-08-14T11:00:00.000Z"
superseded_by: "D-ed25519-jwt-signing-in-kestrel"
tags: ["decision", "kestrel", "jwt", "hs256", "superseded"]
links: ["D-ed25519-jwt-signing-in-kestrel"]
---

Early MVP decision using HMAC-SHA256 (HS256) shared secrets for signing Kestrel JWTs across microservices.

**Superseded in April 2026** by [[D-ed25519-jwt-signing-in-kestrel]] because any compromised verifier pod could forge tokens for arbitrary tenants.
