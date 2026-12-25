---
id: "D-ed25519-jwt-signing-in-kestrel"
tier: "transitive"
kind: "decision"
title: "Use Ed25519 asymmetric JWT signing in Kestrel"
status: "active"
band: "verified"
created: "2026-04-02T11:00:00.000Z"
supersedes: "D-hs256-shared-secret-tokens"
tags: ["decision", "kestrel", "jwt", "ed25519", "security"]
links: ["K-kestrel-auth-gateway", "D-hs256-shared-secret-tokens"]
---

Kestrel signs all internal and customer-facing JWT access tokens with **Ed25519** (`EdDSA`) asymmetric key pairs, publishing public keys over JWKS.

## Why Ed25519
- Downstream services (Harbor, Cinder, Loom) verify tokens using only the public key, eliminating the blast radius of a shared signing secret.
- Signatures are compact (64 bytes) and verify faster than RSA-2048 under high QPS.
- Supersedes [[D-hs256-shared-secret-tokens]].
