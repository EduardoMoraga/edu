---
id: "L-postmortem-2026-10-kestrel-jwks-cache-expiry"
tier: "transitive"
kind: "lesson"
title: "Postmortem 2026-10: Kestrel emergency key rotation broke 24h JWKS caches"
status: "proven"
band: "verified"
created: "2026-10-08T14:30:00.000Z"
tags: ["lesson", "postmortem", "kestrel", "jwks", "rotation"]
links: ["K-kestrel-auth-gateway", "2026-10-19-kestrel-key-rotation-drill-b2c3d4e5"]
---

During a planned key-rotation test, Harbor rejected valid freshly minted JWTs for 22 minutes until pods were manually restarted.

## Root Cause
Harbor's JWT middleware cached `/.well-known/jwks.json` for 24 hours and immediately returned HTTP 401 on any unknown `kid` without attempting a cache refresh.

## Durable Lesson
- Downstream verifiers must trigger a rate-limited on-demand JWKS refresh (max once per 30 seconds) whenever an incoming token presents an unseen `kid`.
- Emergency key rotations must be verified quarterly via automated game-day drills.
