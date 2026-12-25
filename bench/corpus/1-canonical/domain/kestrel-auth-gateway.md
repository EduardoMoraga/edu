---
id: "K-kestrel-auth-gateway"
tier: "canonical"
kind: "domain"
title: "Kestrel Auth Gateway"
status: "accepted"
band: "verified"
created: "2026-01-25T10:00:00.000Z"
tags: ["kestrel", "auth", "jwt", "security"]
links: ["D-ed25519-jwt-signing-in-kestrel", "L-postmortem-2026-10-kestrel-jwks-cache-expiry", "K-priya-nair-security-lead"]
---

Kestrel is the edge authentication and authorization gateway sitting in front of Harbor, Cinder, Loom, and customer admin APIs.

## Token Model
- Issues short-lived (15-minute) JWT access tokens signed with Ed25519 keys published via `/.well-known/jwks.json`.
- Ingestion API keys use opaque prefixed tokens (`nw_live_...`) hashed with SHA-256 at rest and scoped to specific tenant projects.
- Tenant RBAC enforces four roles: `viewer`, `editor`, `billing_admin`, and `org_owner`.

## Key Rotation
Signing keys rotate every 90 days with a 7-day dual-publish overlap window in JWKS so downstream verifiers transition cleanly without rejecting in-flight tokens.
